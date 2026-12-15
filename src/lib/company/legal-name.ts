import { z } from "zod";

export const requiredCompanyLegalNameSchema = z.string({ error: "Escribe la razón social." })
  .trim()
  .min(1, "La razón social es obligatoria.")
  .max(240, "La razón social no puede exceder 240 caracteres.");
