import { downloadApk } from "@/features/android-download/download";
import { androidRelease141 } from "@/features/android-download/release";
export const maxDuration = 300;
export const GET = (request: Request) => downloadApk(request, androidRelease141);
export const HEAD = GET;
