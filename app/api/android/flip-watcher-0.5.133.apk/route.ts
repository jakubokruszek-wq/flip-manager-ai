import { downloadApk } from "@/features/android-download/download";
import { androidRelease133 } from "@/features/android-download/release";
export const maxDuration = 300;
export const GET = (request: Request) => downloadApk(request, androidRelease133);
export const HEAD = GET;
