import { createHash, randomUUID } from "node:crypto";
import { operatorAuthorizationResponse, OperatorAuthorizationError, requireOperator } from "@/features/auth/operator";
import { rentalAccess, saveRental, UUID } from "@/features/rentals/server";
import { fileKinds as fileCategories } from "@/features/rentals/model";
import { MAX_FILE_SIZE, PRIVATE_BUCKET, validateFile } from "@/features/property-workspace/files";
type Context = { params: Promise<{ id: string }> };
async function input(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader(); if (!reader) throw new Error("Brak danych pliku.");
  const chunks: Uint8Array[] = []; let size = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 16384) throw new Error("Za dużo danych pliku."); chunks.push(value); } }
  finally { await reader.cancel(); }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Nieprawidłowe dane pliku.");
  return value as Record<string, unknown>;
}
function responseError(error: unknown) {
  if (error instanceof OperatorAuthorizationError) return operatorAuthorizationResponse(error);
  return Response.json({ message: error instanceof Error ? error.message : "Nie udało się zapisać dokumentu." }, { status: 400 });
}
export async function POST(request: Request, { params }: Context) {
  try {
    const { id } = await params; const { db, operator, record } = await rentalAccess(id, await requireOperator()); const body = await input(request);
    if (body.action === "prepare") {
      if(body.renovationId!==null && (typeof body.renovationId!=="string" || !record.data.renovations.some((r:{id:string})=>r.id===body.renovationId)))throw Error("Wybierz istniejący remont.");
      if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 200 || typeof body.category !== "string" || !Object.hasOwn(fileCategories, body.category) || typeof body.mime !== "string" || !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(body.mime) || !Number.isSafeInteger(body.size) || Number(body.size) <= 0 || Number(body.size) > MAX_FILE_SIZE || typeof body.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.sha256)) throw new Error("Wybierz JPG, PNG, WebP lub PDF do 12 MB i kategorię dokumentu.");
      // Best-effort reclamation of abandoned uploads belonging to this operator.
      const { data: expired } = await db.from("rental_uploads").select("id,path").eq("owner_id", operator.id).lt("expires_at", new Date().toISOString()).limit(20);
      for (const row of expired ?? []) {
        const { data: completed } = await db.from("rental_files").select("id").eq("id", row.id).maybeSingle();
        const result = completed ? { error: null } : await db.storage.from(PRIVATE_BUCKET).remove([row.path]);
        if (!result.error) await db.from("rental_uploads").delete().eq("id", row.id).eq("owner_id", operator.id);
      }
      const [existingResult, countResult] = await Promise.all([
        db.from("rental_files").select("id,category").eq("rental_id", id).eq("owner_id", operator.id).eq("sha256", body.sha256).maybeSingle(),
        db.from("rental_files").select("id", { count: "exact", head: true }).eq("rental_id", id).eq("owner_id", operator.id),
      ]);
      if (existingResult.error || countResult.error) throw new Error("Nie udało się sprawdzić zapisanych dokumentów.");
      if (existingResult.data) return Response.json({ id: existingResult.data.id, duplicate: true });
      if ((countResult.count ?? 0) >= 500) throw new Error("Ta nieruchomość ma już 500 załączników.");
      const fileId = randomUUID(); const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" }[body.mime]!;
      const path = `${operator.id}/rentals/${id}/${fileId}.${extension}`;
      const { error } = await db.from("rental_uploads").insert({ id: fileId, rental_id: id, owner_id: operator.id, name: body.name.replace(/[\x00-\x1f/\\]/g, "_").trim(), category: body.category, mime: body.mime, size: body.size, sha256: body.sha256, path, renovation_id:body.renovationId });
      if (error) throw new Error("Nie udało się przygotować przesyłania dokumentu.");
      const signed = await db.storage.from(PRIVATE_BUCKET).createSignedUploadUrl(path, { upsert: false });
      if (signed.error || !signed.data) { await db.from("rental_uploads").delete().eq("id", fileId).eq("owner_id", operator.id); throw new Error("Nie udało się otworzyć przesyłania. Spróbuj ponownie."); }
      return Response.json({ id: fileId, uploadUrl: signed.data.signedUrl, duplicate: false });
    }
    if (body.action !== "finalize" || typeof body.id !== "string" || !UUID.test(body.id)) throw new Error("Nieprawidłowa operacja dokumentu.");
    const previous = await db.from("rental_files").select("id").eq("id", body.id).eq("rental_id", id).eq("owner_id", operator.id).maybeSingle();
    if (previous.error) throw new Error("Nie udało się sprawdzić dokumentu.");
    if (previous.data) return Response.json({ id: previous.data.id, duplicate: false });
    const pending = await db.from("rental_uploads").select("*").eq("id", body.id).eq("rental_id", id).eq("owner_id", operator.id).maybeSingle();
    if (pending.error || !pending.data || Date.parse(pending.data.expires_at) <= Date.now()) throw new Error("Przesyłanie wygasło. Wybierz dokument ponownie.");
    const upload = pending.data;
    const cancel = async () => { const removed = await db.storage.from(PRIVATE_BUCKET).remove([upload.path]); if (!removed.error) await db.from("rental_uploads").delete().eq("id", upload.id).eq("owner_id", operator.id); };
    const downloaded = await db.storage.from(PRIVATE_BUCKET).download(upload.path);
    if (downloaded.error || !downloaded.data) throw new Error("Plik jeszcze nie dotarł. Wybierz go ponownie, aby ponowić przesyłanie.");
    const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
    try {
      const checked = validateFile(bytes, upload.category);
      if (bytes.length !== upload.size || checked.mime !== upload.mime || createHash("sha256").update(bytes).digest("hex") !== upload.sha256) throw new Error("Treść pliku nie zgadza się z przygotowanym dokumentem.");
    } catch (error) { await cancel(); throw error; }
    const { error: insertError } = await db.from("rental_files").insert({ id: upload.id, rental_id: id, owner_id: operator.id, name: upload.name, category: upload.category, mime: upload.mime, size: upload.size, path: upload.path, sha256: upload.sha256, renovation_id:upload.renovation_id });
    if (insertError) {
      if (insertError.code === "23505") {
        const existing = await db.from("rental_files").select("id,path").eq("rental_id", id).eq("owner_id", operator.id).eq("sha256", upload.sha256).maybeSingle();
        if (existing.data) { if (existing.data.path !== upload.path) await cancel(); return Response.json({ id: existing.data.id, duplicate: true }); }
      }
      throw new Error("Plik przesłano, ale nie udało się go przypisać. Spróbuj ponownie.");
    }
    await db.from("rental_uploads").delete().eq("id", upload.id).eq("owner_id", operator.id);
    return Response.json({ id: upload.id, duplicate: false }, { status: 201 });
  } catch (error) { return responseError(error); }
}
export async function PATCH(request: Request, { params }: Context) {
  try {
    const { id } = await params; const { db, operator } = await rentalAccess(id, await requireOperator()); const body = await input(request);
    if (typeof body.id !== "string" || !UUID.test(body.id) || typeof body.name !== "string" || !body.name.trim() || body.name.length > 200 || typeof body.category !== "string" || !Object.hasOwn(fileCategories, body.category)) throw new Error("Wpisz nazwę i kategorię dokumentu.");
    const current = await db.from("rental_files").select("mime").eq("id", body.id).eq("rental_id", id).eq("owner_id", operator.id).maybeSingle();
    if (current.error || !current.data) throw new Error("Nie znaleziono dokumentu.");
    if (current.data.mime === "application/pdf" && ["viewing", "before", "during", "after"].includes(body.category)) throw new Error("W tej kategorii wybierz zdjęcie.");
    const { data: file, error } = await db.from("rental_files").update({ name: body.name.replace(/[\x00-\x1f/\\]/g, "_").trim(), category: body.category }).eq("id", body.id).eq("rental_id", id).eq("owner_id", operator.id).select("id").maybeSingle();
    if (error || !file) throw new Error("Nie udało się zaktualizować dokumentu.");
    return Response.json({ id: file.id });
  } catch (error) { return responseError(error); }
}

export async function GET(_request:Request,{params}:Context){try{const {db,operator}=await rentalAccess((await params).id,await requireOperator());const rows=await db.from("rental_files").select("id,name,category,mime,path,renovation_id,created_at").eq("rental_id",(await params).id).eq("owner_id",operator.id).order("created_at",{ascending:false});if(rows.error)throw Error("Nie udało się pobrać plików.");const files=await Promise.all(rows.data.map(async row=>{const signed=await db.storage.from(PRIVATE_BUCKET).createSignedUrl(row.path,3600);const {path:privatePath,...publicRow}=row;void privatePath;const download=signed.data?.signedUrl?new URL(signed.data.signedUrl):null;if(download)download.searchParams.set("download",row.name);return {...publicRow,url:signed.data?.signedUrl??null,downloadUrl:download?.toString()??null};}));return Response.json({files},{headers:{"Cache-Control":"private, no-store"}});}catch(e){return responseError(e);}}
export async function DELETE(request:Request,{params}:Context){try{const {db,operator,record}=await rentalAccess((await params).id,await requireOperator());const body=await input(request);if(typeof body.id!=="string"||!UUID.test(body.id))throw Error("Nieprawidłowy plik.");const found=await db.from("rental_files").select("path").eq("id",body.id).eq("rental_id",(await params).id).eq("owner_id",operator.id).maybeSingle();if(found.error)throw Error("Nie udało się odczytać pliku.");if(found.data){if((record.data.closeouts??[]).some((c:{fileIds:string[]})=>c.fileIds.includes(body.id as string)))throw Error('Plik jest załącznikiem rozliczenia końcowego. Najpierw usuń powiązanie w rozliczeniu.');if(record.data.coverFileId===body.id)await saveRental(operator.id,(await params).id,{...record.data,coverFileId:null},record.version);const removed=await db.storage.from(PRIVATE_BUCKET).remove([found.data.path]);if(removed.error)throw Error("Nie udało się usunąć pliku.");const cleared=await db.from("rental_files").delete().eq("id",body.id).eq("owner_id",operator.id);if(cleared.error)throw Error("Nie udało się usunąć wpisu pliku.");}return Response.json({ok:true});}catch(e){return responseError(e);}}
