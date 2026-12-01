import { withApiKey } from "@/server/api-v1/handler";
import * as h from "@/server/http/contact-activities-complemento";

export const dynamic = "force-dynamic";

export const POST = withApiKey("operate", h.COMPLEMENTO);
