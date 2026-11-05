// Lambda entry point: serves the admin UI and its JSON API under /admin.
import { createHandler } from "./http";
import { presignUpload } from "./media";

export const handler = createHandler(presignUpload);
