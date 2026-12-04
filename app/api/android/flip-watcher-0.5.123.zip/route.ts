import { downloadApk } from "@/features/android-download/download";
import { androidZip123 } from "@/features/android-download/release";
export const maxDuration = 300;
export const GET = (request: Request) => downloadApk(request, androidZip123);
export const HEAD = GET;
