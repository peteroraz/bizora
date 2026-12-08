import { PAYMENT_PROOF_MAX_BYTES } from "@bizora/contracts";
import { ApiError } from "../../common/errors.js";
import { imageSize } from "../branding/logo-image.js";

/** A photo or PDF of a payment, checked to be what it says it is (ADR-087, ADR-097). */
export function readPaymentProof(input: { contentType: string; dataBase64: string }, field = "proof") {
  const data = Buffer.from(input.dataBase64, "base64");
  const ok =
    data.length > 0 &&
    data.length <= PAYMENT_PROOF_MAX_BYTES &&
    (input.contentType === "application/pdf" ? data.subarray(0, 5).toString("latin1") === "%PDF-" : imageSize(data)?.type === input.contentType);
  if (!ok) throw new ApiError("VALIDATION_FAILED", "That file could not be read. Use a photo or a PDF of the payment, at most 2 MB.", 400, [{ field, message: "Not a photo or PDF." }]);
  return { data, type: input.contentType };
}
