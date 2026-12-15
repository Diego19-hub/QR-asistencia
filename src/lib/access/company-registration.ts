import { z } from "zod";
import { requiredCompanyLegalNameSchema } from "../company/legal-name.ts";

import {
  INVITATION_FULL_NAME_MAX_LENGTH,
  INVITATION_FULL_NAME_MIN_LENGTH,
  INVITATION_PASSWORD_MAX_LENGTH,
  INVITATION_PASSWORD_MIN_LENGTH,
  normalizeInvitationFullName,
} from "./invitation-password.ts";

export type CompanyRegistrationField =
  | "fullName"
  | "email"
  | "password"
  | "confirmation"
  | "taxpayerType"
  | "companyName"
  | "legalName"
  | "address"
  | "employerRegistrationNumber"
  | "rfc";

export const COMPANY_REGISTRATION_FIELDS = [
  "fullName",
  "email",
  "password",
  "confirmation",
  "taxpayerType",
  "companyName",
  "legalName",
  "address",
  "employerRegistrationNumber",
  "rfc",
] as const satisfies readonly CompanyRegistrationField[];

const companyRegistrationFieldSet = new Set<string>(COMPANY_REGISTRATION_FIELDS);

export function companyRegistrationFieldErrors(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): Partial<Record<CompanyRegistrationField, string>> {
  const errors: Partial<Record<CompanyRegistrationField, string>> = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (typeof field === "string" && companyRegistrationFieldSet.has(field)) {
      const registrationField = field as CompanyRegistrationField;
      errors[registrationField] ??= issue.message;
    }
  }
  return errors;
}

const legalEntityRfc = /^[A-Z&Ñ]{3}\d{6}[A-Z0-9]{3}$/;
const physicalPersonRfc = /^[A-Z&Ñ]{4}\d{6}[A-Z0-9]{3}$/;

export function rfcPatternForTaxpayerType(taxpayerType: "physical_person_business" | "legal_entity") {
  return taxpayerType === "physical_person_business" ? physicalPersonRfc : legalEntityRfc;
}

export const companyDetailsSchema = z.object({
  taxpayerType: z.enum(["physical_person_business", "legal_entity"], { error: "Selecciona el tipo de contribuyente." }),
  companyName: z.string({ error: "Escribe el nombre de la empresa." }).trim().min(1, "Escribe el nombre de la empresa.").max(180, "El nombre de la empresa no puede exceder 180 caracteres."),
  legalName: requiredCompanyLegalNameSchema,
  address: z.string({ error: "Escribe el domicilio de la empresa." }).trim().min(1, "Escribe el domicilio de la empresa.").max(500, "El domicilio no puede exceder 500 caracteres."),
  employerRegistrationNumber: z.string({ error: "Escribe el número de registro patronal." }).trim().min(1, "Escribe el número de registro patronal.").max(64, "El registro patronal no puede exceder 64 caracteres."),
  rfc: z.preprocess((value) => typeof value === "string" ? value.trim().toUpperCase() : value, z.string({ error: "Escribe el RFC." })),
}).strict().superRefine((value, context) => {
  const expectedLength = value.taxpayerType === "physical_person_business" ? 13 : 12;
  const pattern = rfcPatternForTaxpayerType(value.taxpayerType);
  if (value.rfc.length !== expectedLength || !pattern.test(value.rfc)) {
    context.addIssue({ code: "custom", path: ["rfc"], message: `El RFC debe tener ${expectedLength} caracteres y un formato válido.` });
  }
});

const fullNameSchema = z.string({ error: "Escribe tu nombre completo." })
  .transform((value) => normalizeInvitationFullName(value))
  .refine((value): value is string => value !== null, "Escribe tu nombre completo.");

export const ownerRegistrationSchema = z.object({
  fullName: fullNameSchema,
  email: z.string({ error: "Escribe un correo electrónico válido." }).trim().email("Escribe un correo electrónico válido.").max(254, "El correo no puede exceder 254 caracteres.").transform((value) => value.toLowerCase()),
  password: z.string({ error: "Escribe una contraseña." }).min(INVITATION_PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${INVITATION_PASSWORD_MIN_LENGTH} caracteres.`).max(INVITATION_PASSWORD_MAX_LENGTH, `La contraseña no puede exceder ${INVITATION_PASSWORD_MAX_LENGTH} caracteres.`),
  confirmation: z.string({ error: "Confirma tu contraseña." }).min(INVITATION_PASSWORD_MIN_LENGTH, `La confirmación debe tener al menos ${INVITATION_PASSWORD_MIN_LENGTH} caracteres.`).max(INVITATION_PASSWORD_MAX_LENGTH, `La confirmación no puede exceder ${INVITATION_PASSWORD_MAX_LENGTH} caracteres.`),
  ...companyDetailsSchema.shape,
}).strict().superRefine((value, context) => {
  if (value.password !== value.confirmation) {
    context.addIssue({ code: "custom", path: ["confirmation"], message: "Las contraseñas no coinciden." });
  }
});

export type CompanyDetails = z.infer<typeof companyDetailsSchema>;
export type OwnerRegistration = z.infer<typeof ownerRegistrationSchema>;
export type CompanyRegistrationActionState = {
  status: "idle" | "error" | "account-has-company";
  message?: string;
  fieldErrors?: Partial<Record<CompanyRegistrationField, string>>;
};

export const COMPANY_REGISTRATION_PASSWORD_MIN_LENGTH = INVITATION_PASSWORD_MIN_LENGTH;
export const COMPANY_REGISTRATION_PASSWORD_MAX_LENGTH = INVITATION_PASSWORD_MAX_LENGTH;
export const COMPANY_REGISTRATION_FULL_NAME_MIN_LENGTH = INVITATION_FULL_NAME_MIN_LENGTH;
export const COMPANY_REGISTRATION_FULL_NAME_MAX_LENGTH = INVITATION_FULL_NAME_MAX_LENGTH;
