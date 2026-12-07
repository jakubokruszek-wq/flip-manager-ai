import { downloadApk } from "@/features/android-download/download";
import { androidZip124 } from "@/features/android-download/release";
export const maxDuration = 300;
export const GET = (request: Request) => downloadApk(request, androidZip124);
export const HEAD = GET;
