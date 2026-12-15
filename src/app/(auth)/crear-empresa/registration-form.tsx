"use client";

import Link from "next/link";
import { useActionState, useState, type FormEvent } from "react";

import {
  COMPANY_REGISTRATION_FULL_NAME_MAX_LENGTH,
  COMPANY_REGISTRATION_FULL_NAME_MIN_LENGTH,
  COMPANY_REGISTRATION_PASSWORD_MAX_LENGTH,
  COMPANY_REGISTRATION_PASSWORD_MIN_LENGTH,
  companyDetailsSchema,
  companyRegistrationFieldErrors,
  ownerRegistrationSchema,
  rfcPatternForTaxpayerType,
  type CompanyDetails,
  type CompanyRegistrationActionState,
  type CompanyRegistrationField,
} from "@/lib/access/company-registration";
import { completeFirstCompany, registerOwner } from "./actions";
import { LegalDocumentLinks } from "@/components/legal/legal-document-links";

const initialState: CompanyRegistrationActionState = { status: "idle" };
const initialCompanyDetails: CompanyDetails = {
  taxpayerType: "physical_person_business",
  companyName: "",
  legalName: "",
  address: "",
  employerRegistrationNumber: "",
  rfc: "",
};
const inputClassName = "mt-1.5 h-12 w-full rounded-xl border border-slate-300 px-3.5 text-base text-slate-950 outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10 disabled:bg-slate-100";
const invalidInputClassName = "border-rose-600 focus:border-rose-600 focus:ring-rose-600/10";

function Message({ state }: { state: CompanyRegistrationActionState }) {
  if (state.status === "idle" || !state.message) return null;
  return <div role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800"><p>{state.message}</p></div>;
}

function FieldError({ field, message }: { field: CompanyRegistrationField; message?: string }) {
  return message ? <p id={`${field}-error`} role="alert" className="mt-1 text-sm font-normal text-rose-700">{message}</p> : null;
}

function inputDescription(field: CompanyRegistrationField, error?: string) {
  return error ? `${field}-error` : undefined;
}

function validateBeforeSubmit(
  event: FormEvent<HTMLFormElement>,
  setErrors: (errors: Partial<Record<CompanyRegistrationField, string>>) => void,
  clearDismissed: () => void,
  schema: typeof companyDetailsSchema | typeof ownerRegistrationSchema,
) {
  clearDismissed();
  const parsed = schema.safeParse(Object.fromEntries(new FormData(event.currentTarget).entries()));
  if (!parsed.success) {
    event.preventDefault();
    setErrors(companyRegistrationFieldErrors(parsed.error.issues));
    return;
  }
  setErrors({});
}

function CompanyFields({
  pending,
  errors,
  onClearError,
}: {
  pending: boolean;
  errors: Partial<Record<CompanyRegistrationField, string>>;
  onClearError: (field: CompanyRegistrationField) => void;
}) {
  const [details, setDetails] = useState(initialCompanyDetails);
  const rfcLength = details.taxpayerType === "physical_person_business" ? 13 : 12;
  const update = <K extends keyof CompanyDetails>(field: K, value: CompanyDetails[K]) => {
    setDetails((previous) => ({ ...previous, [field]: value }));
    onClearError(field);
  };
  const errorClass = (field: CompanyRegistrationField) => errors[field] ? invalidInputClassName : "";

  return <>
    <fieldset aria-describedby={inputDescription("taxpayerType", errors.taxpayerType)} className="space-y-2">
      <legend className="block text-sm font-medium text-slate-800">¿A nombre de quién opera el negocio? *</legend>
      <label className="flex items-start gap-2 text-sm text-slate-800"><input type="radio" name="taxpayerType" value="physical_person_business" checked={details.taxpayerType === "physical_person_business"} onChange={() => update("taxpayerType", "physical_person_business")} required disabled={pending} aria-describedby={inputDescription("taxpayerType", errors.taxpayerType)} />Persona física con actividad empresarial</label>
      <label className="flex items-start gap-2 text-sm text-slate-800"><input type="radio" name="taxpayerType" value="legal_entity" checked={details.taxpayerType === "legal_entity"} onChange={() => update("taxpayerType", "legal_entity")} required disabled={pending} aria-describedby={inputDescription("taxpayerType", errors.taxpayerType)} />Persona moral</label>
      <FieldError field="taxpayerType" message={errors.taxpayerType} />
    </fieldset>
    <label htmlFor="companyName" className="block text-sm font-medium text-slate-800">Nombre de la empresa *
      <input id="companyName" name="companyName" type="text" autoComplete="organization" maxLength={180} required disabled={pending} value={details.companyName} onChange={(event) => update("companyName", event.currentTarget.value)} aria-invalid={Boolean(errors.companyName)} aria-describedby={inputDescription("companyName", errors.companyName)} className={`${inputClassName} ${errorClass("companyName")}`} />
      <FieldError field="companyName" message={errors.companyName} />
    </label>
    <label htmlFor="legalName" className="block text-sm font-medium text-slate-800">Razón social *
      <input id="legalName" name="legalName" type="text" autoComplete="organization-title" maxLength={240} required disabled={pending} value={details.legalName} onChange={(event) => update("legalName", event.currentTarget.value)} aria-invalid={Boolean(errors.legalName)} aria-describedby={inputDescription("legalName", errors.legalName)} className={`${inputClassName} ${errorClass("legalName")}`} />
      <FieldError field="legalName" message={errors.legalName} />
    </label>
    <label htmlFor="address" className="block text-sm font-medium text-slate-800">Domicilio de la empresa *
      <textarea id="address" name="address" autoComplete="street-address" maxLength={500} required disabled={pending} value={details.address} onChange={(event) => update("address", event.currentTarget.value)} aria-invalid={Boolean(errors.address)} aria-describedby={inputDescription("address", errors.address)} className={`mt-1.5 min-h-24 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base text-slate-950 outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10 disabled:bg-slate-100 ${errorClass("address")}`} />
      <FieldError field="address" message={errors.address} />
    </label>
    <label htmlFor="rfc" className="block text-sm font-medium text-slate-800">RFC *
      <input id="rfc" name="rfc" type="text" autoComplete="off" maxLength={rfcLength} minLength={rfcLength} pattern={rfcPatternForTaxpayerType(details.taxpayerType).source} title={`Escribe un RFC de ${rfcLength} caracteres con el formato correspondiente.`} required disabled={pending} value={details.rfc} onChange={(event) => update("rfc", event.currentTarget.value.toUpperCase())} aria-invalid={Boolean(errors.rfc)} aria-describedby={inputDescription("rfc", errors.rfc)} className={`${inputClassName} uppercase ${errorClass("rfc")}`} placeholder={`${rfcLength} caracteres`} />
      <FieldError field="rfc" message={errors.rfc} />
    </label>
    <p className="text-xs leading-5 text-slate-600">Aceptamos letras minúsculas y las convertimos a mayúsculas. La aplicación valida el formato del RFC, no su vigencia ante el SAT.</p>
    <label htmlFor="employerRegistrationNumber" className="block text-sm font-medium text-slate-800">Número de registro patronal *
      <input id="employerRegistrationNumber" name="employerRegistrationNumber" type="text" autoComplete="off" maxLength={64} required disabled={pending} value={details.employerRegistrationNumber} onChange={(event) => update("employerRegistrationNumber", event.currentTarget.value)} aria-invalid={Boolean(errors.employerRegistrationNumber)} aria-describedby={inputDescription("employerRegistrationNumber", errors.employerRegistrationNumber)} className={`${inputClassName} ${errorClass("employerRegistrationNumber")}`} />
      <FieldError field="employerRegistrationNumber" message={errors.employerRegistrationNumber} />
    </label>
  </>;
}

function companyAndClientErrors(
  serverErrors: CompanyRegistrationActionState["fieldErrors"],
  clientErrors: Partial<Record<CompanyRegistrationField, string>>,
  dismissedErrors: Partial<Record<CompanyRegistrationField, boolean>>,
) {
  const errors = { ...serverErrors, ...clientErrors };
  for (const field of Object.keys(dismissedErrors) as CompanyRegistrationField[]) {
    if (dismissedErrors[field]) delete errors[field];
  }
  return errors;
}

export function OwnerRegistrationForm({ fullName = "", legalDocumentsAvailable = false }: { fullName?: string; legalDocumentsAvailable?: boolean }) {
  const [state, action, pending] = useActionState(registerOwner, initialState);
  const [clientErrors, setClientErrors] = useState<Partial<Record<CompanyRegistrationField, string>>>({});
  const [dismissedErrors, setDismissedErrors] = useState<Partial<Record<CompanyRegistrationField, boolean>>>({});
  const errors = companyAndClientErrors(state.fieldErrors, clientErrors, dismissedErrors);
  const clearFieldError = (field: CompanyRegistrationField) => {
    setClientErrors((current) => { const next = { ...current }; delete next[field]; return next; });
    setDismissedErrors((current) => ({ ...current, [field]: true }));
  };
  return <form action={action} noValidate onSubmit={(event) => validateBeforeSubmit(event, setClientErrors, () => setDismissedErrors({}), ownerRegistrationSchema)} className="space-y-4">
    <Link href="/login?next=%2Fcrear-empresa" className="flex min-h-12 w-full items-center justify-center rounded-xl border border-blue-200 bg-blue-50 px-4 text-sm font-semibold text-blue-800 transition hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-600/20">Ya tengo una cuenta · Iniciar sesión</Link>
    <Message state={state} />
    <label htmlFor="fullName" className="block text-sm font-medium text-slate-800">Nombre completo del propietario
      <input id="fullName" name="fullName" type="text" autoComplete="name" minLength={COMPANY_REGISTRATION_FULL_NAME_MIN_LENGTH} maxLength={COMPANY_REGISTRATION_FULL_NAME_MAX_LENGTH} defaultValue={fullName} required disabled={pending} aria-invalid={Boolean(errors.fullName)} aria-describedby={inputDescription("fullName", errors.fullName)} className={`${inputClassName} ${errors.fullName ? invalidInputClassName : ""}`} />
      <FieldError field="fullName" message={errors.fullName} />
    </label>
    <label htmlFor="email" className="block text-sm font-medium text-slate-800">Correo electrónico
      <input id="email" name="email" type="email" autoComplete="email" maxLength={254} required disabled={pending} aria-invalid={Boolean(errors.email)} aria-describedby={inputDescription("email", errors.email)} className={`${inputClassName} ${errors.email ? invalidInputClassName : ""}`} />
      <FieldError field="email" message={errors.email} />
    </label>
    <label htmlFor="password" className="block text-sm font-medium text-slate-800">Contraseña
      <input id="password" name="password" type="password" autoComplete="new-password" minLength={COMPANY_REGISTRATION_PASSWORD_MIN_LENGTH} maxLength={COMPANY_REGISTRATION_PASSWORD_MAX_LENGTH} required disabled={pending} aria-invalid={Boolean(errors.password)} aria-describedby={inputDescription("password", errors.password)} className={`${inputClassName} ${errors.password ? invalidInputClassName : ""}`} />
      <FieldError field="password" message={errors.password} />
    </label>
    <label htmlFor="confirmation" className="block text-sm font-medium text-slate-800">Confirmar contraseña
      <input id="confirmation" name="confirmation" type="password" autoComplete="new-password" minLength={COMPANY_REGISTRATION_PASSWORD_MIN_LENGTH} maxLength={COMPANY_REGISTRATION_PASSWORD_MAX_LENGTH} required disabled={pending} aria-invalid={Boolean(errors.confirmation)} aria-describedby={inputDescription("confirmation", errors.confirmation)} className={`${inputClassName} ${errors.confirmation ? invalidInputClassName : ""}`} />
      <FieldError field="confirmation" message={errors.confirmation} />
    </label>
    <CompanyFields pending={pending} errors={errors} onClearError={clearFieldError} />
    <p className="text-xs leading-5 text-slate-600">Al crear la cuenta, iniciarás sesión automáticamente. No necesitas confirmar tu correo; la empresa y tu rol de propietaria se guardan juntos.</p>
    <button type="submit" disabled={pending} className="min-h-12 w-full rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white transition hover:bg-blue-800 active:bg-blue-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-600/30 disabled:cursor-wait disabled:opacity-60">{pending ? "Creando cuenta…" : "Crear cuenta y empresa"}</button>
    <LegalDocumentLinks enabled={legalDocumentsAvailable} />
  </form>;
}

export function FirstCompanyCompletionForm({ fullName = "", legalDocumentsAvailable = false }: { fullName?: string; legalDocumentsAvailable?: boolean }) {
  const [state, action, pending] = useActionState(completeFirstCompany, initialState);
  const [clientErrors, setClientErrors] = useState<Partial<Record<CompanyRegistrationField, string>>>({});
  const [dismissedErrors, setDismissedErrors] = useState<Partial<Record<CompanyRegistrationField, boolean>>>({});
  const errors = companyAndClientErrors(state.fieldErrors, clientErrors, dismissedErrors);
  const clearFieldError = (field: CompanyRegistrationField) => {
    setClientErrors((current) => { const next = { ...current }; delete next[field]; return next; });
    setDismissedErrors((current) => ({ ...current, [field]: true }));
  };
  return <form action={action} noValidate onSubmit={(event) => validateBeforeSubmit(event, setClientErrors, () => setDismissedErrors({}), companyDetailsSchema)} className="space-y-4">
    {fullName ? <p className="rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-950">Sesión lista para <strong>{fullName}</strong>. El nombre solo se usa como dato de presentación.</p> : null}
    <Message state={state} />
    <CompanyFields pending={pending} errors={errors} onClearError={clearFieldError} />
    <p className="text-xs leading-5 text-slate-600">La empresa y tu rol de propietaria se crearán juntos con la sesión actual. Tus otras membresías no cambiarán.</p>
    <button type="submit" disabled={pending} className="min-h-12 w-full rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white transition hover:bg-blue-800 active:bg-blue-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-600/30 disabled:cursor-wait disabled:opacity-60">{pending ? "Creando empresa…" : "Crear empresa"}</button>
    <p className="text-center text-sm text-slate-600"><Link href="/seleccionar-empresa" prefetch={false} className="font-semibold text-blue-700 underline underline-offset-2">Volver a mis empresas y roles</Link></p>
    <LegalDocumentLinks enabled={legalDocumentsAvailable} />
  </form>;
}
