import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { companyDetailsSchema, companyRegistrationFieldErrors, ownerRegistrationSchema } from "../src/lib/access/company-registration.ts";
import { requiredCompanyLegalNameSchema } from "../src/lib/company/legal-name.ts";

const root = new URL("../", import.meta.url);

test("owner registration validates and normalizes presentation identity without changing the password", () => {
  const parsed = ownerRegistrationSchema.parse({
    fullName: "  Ana   María Ortega ",
    email: " OWNER@EXAMPLE.INVALID ",
    password: " password with spaces ",
    confirmation: " password with spaces ",
    companyName: "  Empresa QA  ",
    legalName: "  Razón Social QA ",
    address: "  Domicilio QA  ",
    employerRegistrationNumber: "  RP-123  ",
    taxpayerType: "legal_entity",
    rfc: " abc010203xyz ",
  });
  assert.equal(parsed.fullName, "Ana María Ortega");
  assert.equal(parsed.email, "owner@example.invalid");
  assert.equal(parsed.password, " password with spaces ");
  assert.equal(parsed.confirmation, parsed.password);
  assert.equal(parsed.companyName, "Empresa QA");
  assert.equal(parsed.legalName, "Razón Social QA");
  assert.equal(parsed.address, "Domicilio QA");
  assert.equal(parsed.employerRegistrationNumber, "RP-123");
  assert.equal(parsed.rfc, "ABC010203XYZ");
});

test("registration rejects invalid names, emails, password mismatch, short passwords and malformed RFC", () => {
  const valid = { fullName: "Ana QA", email: "ana@example.invalid", password: "123456", confirmation: "123456", companyName: "Empresa QA", legalName: "Razón social QA", address: "Domicilio QA", employerRegistrationNumber: "RP-123", taxpayerType: "legal_entity", rfc: "abc010203xyz" };
  const companyValid = { companyName: "Empresa QA", legalName: "Razón social QA", address: "Domicilio QA", employerRegistrationNumber: "RP-123", taxpayerType: "legal_entity", rfc: "abc010203xyz" };
  assert.equal(ownerRegistrationSchema.safeParse({ ...valid, fullName: "A" }).success, false);
  assert.equal(ownerRegistrationSchema.safeParse({ ...valid, email: "invalid" }).success, false);
  assert.equal(ownerRegistrationSchema.safeParse({ ...valid, password: "12345", confirmation: "12345" }).success, false);
  assert.equal(ownerRegistrationSchema.safeParse({ ...valid, confirmation: "654321" }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ companyName: "Empresa QA", legalName: "", address: "Domicilio QA", employerRegistrationNumber: "RP-123", rfc: "NO ES RFC" }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ companyName: "Empresa QA", legalName: "   ", address: "Domicilio QA", employerRegistrationNumber: "RP-123", rfc: "ABC010101ABC" }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ companyName: "Empresa QA", address: "Domicilio QA", employerRegistrationNumber: "RP-123", rfc: "ABC010101ABC" }).success, false);
  assert.equal(requiredCompanyLegalNameSchema.safeParse("   ").success, false);
  assert.equal(requiredCompanyLegalNameSchema.safeParse("  Razón social QA  ").data, "Razón social QA");
  assert.equal(companyDetailsSchema.safeParse({ ...companyValid, address: "x".repeat(501) }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ ...companyValid, employerRegistrationNumber: "x".repeat(65) }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ ...companyValid, companyName: "x".repeat(181) }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ ...companyValid, legalName: "x".repeat(241) }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ ...companyValid, companyName: "" }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ ...companyValid, rfc: "A$C010101AB1" }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ ...companyValid, rfc: "ABC010203XYZ" }).success, true);
  assert.equal(companyDetailsSchema.safeParse({ ...companyValid, rfc: "ABCD010203XYZ1" }).success, false);
  const physicalPerson = { ...companyValid, taxpayerType: "physical_person_business", rfc: "abcd010203xyz" };
  assert.equal(companyDetailsSchema.safeParse(physicalPerson).data?.rfc, "ABCD010203XYZ");
  assert.equal(companyDetailsSchema.safeParse({ ...physicalPerson, rfc: "abc010203xyz" }).success, false);
  assert.equal(companyDetailsSchema.safeParse({ ...physicalPerson, rfc: "ABCD010203XY" }).success, false);
});

test("personas físicas y morales comparten las mismas reglas de RFC y errores de campo", () => {
  const common = { companyName: "Empresa QA", legalName: "Razón social QA", address: "Domicilio QA", employerRegistrationNumber: "RP-123" };
  const physical = companyDetailsSchema.safeParse({ ...common, taxpayerType: "physical_person_business", rfc: "abcd010101abc" });
  const legal = companyDetailsSchema.safeParse({ ...common, taxpayerType: "legal_entity", rfc: "abc010101abc" });
  assert.equal(physical.success, true);
  assert.equal(physical.data?.rfc, "ABCD010101ABC");
  assert.equal(legal.success, true);
  assert.equal(legal.data?.rfc, "ABC010101ABC");

  const invalid = companyDetailsSchema.safeParse({ ...common, taxpayerType: "physical_person_business", rfc: "ABC010101ABC" });
  assert.equal(invalid.success, false);
  if (!invalid.success) {
    assert.match(companyRegistrationFieldErrors(invalid.error.issues).rfc ?? "", /13 caracteres/);
  }
  const missingFields = companyDetailsSchema.safeParse({ ...common, companyName: "", taxpayerType: "legal_entity", rfc: "ABC010101ABC" });
  assert.equal(missingFields.success, false);
  if (!missingFields.success) assert.ok(companyRegistrationFieldErrors(missingFields.error.issues).companyName);

  const invalidOwner = ownerRegistrationSchema.safeParse({ ...common, taxpayerType: "legal_entity", rfc: "ABC010101ABC" });
  assert.equal(invalidOwner.success, false);
  if (!invalidOwner.success) {
    const errors = companyRegistrationFieldErrors(invalidOwner.error.issues);
    assert.match(errors.fullName ?? "", /nombre completo/i);
    assert.match(errors.email ?? "", /correo electrónico/i);
    assert.match(errors.password ?? "", /contraseña/i);
    assert.match(errors.confirmation ?? "", /confirma|confirmación/i);
  }
});

test("login links to first-company registration and no-membership login continues onboarding", async () => {
  const [loginPage, loginAction, registrationPage] = await Promise.all([
    readFile(new URL("src/app/(auth)/login/page.tsx", root), "utf8"),
    readFile(new URL("src/app/(auth)/login/actions.ts", root), "utf8"),
    readFile(new URL("src/app/(auth)/crear-empresa/page.tsx", root), "utf8"),
  ]);
  assert.match(loginPage, /¿No tienes empresa\?\s*<Link href="\/crear-empresa"[^>]*>Crear empresa/);
  assert.match(loginAction, /selected\.kind === "none"\) destination = "\/crear-empresa"/);
  assert.match(registrationPage, /Crear una empresa/);
  assert.match(registrationPage, /Tu cuenta será propietaria únicamente de la nueva empresa/);
  assert.doesNotMatch(registrationPage, /role === "owner"|email_confirmed_at|company_memberships/);
});

test("first-company signup keeps an authenticated session for 30 days and persists company for that identity", async () => {
  const [actions, form, adminShell, companySettings, cookiePreference, cookiePolicy, authConfig, diagnostics] = await Promise.all([
    readFile(new URL("src/app/(auth)/crear-empresa/actions.ts", root), "utf8"),
    readFile(new URL("src/app/(auth)/crear-empresa/registration-form.tsx", root), "utf8"),
    readFile(new URL("src/components/admin/admin-shell.tsx", root), "utf8"),
    readFile(new URL("src/components/admin/company-settings.tsx", root), "utf8"),
    readFile(new URL("src/lib/supabase/session-cookie-preference.ts", root), "utf8"),
    readFile(new URL("src/lib/supabase/session-cookie-policy.ts", root), "utf8"),
    readFile(new URL("supabase/config.toml", root), "utf8"),
    readFile(new URL("src/lib/access/company-registration-diagnostics.ts", root), "utf8"),
  ]);
  assert.match(actions, /signupClient\.auth\.signUp\(\{[\s\S]*?email: parsed\.data\.email,[\s\S]*?password: parsed\.data\.password/);
  assert.match(actions, /data: \{ full_name: parsed\.data\.fullName \}/);
  assert.match(actions, /if \(!data\.session\)[\s\S]*?No se pudo iniciar la sesión/);
  assert.doesNotMatch(actions, /Supabase Auth|Desactiva la confirmación de correo/);
  assert.match(actions, /await setRememberSessionPreference\(true\);[\s\S]*?const signupClient = await createClient\(\);[\s\S]*?signupClient\.auth\.signUp/);
  assert.match(actions, /await clearRememberSessionPreference\(\)/);
  assert.doesNotMatch(actions, /emailRedirectTo|auth\.resend/);
  assert.match(actions, /create_company_for_current_owner/);
  assert.doesNotMatch(actions, /create_first_company_for_current_user|from\("company_memberships"\)/);
  assert.equal(actions.split("No fue posible completar el registro. Revisa los datos o, si ya tienes cuenta, inicia sesión.").length - 1, 3, "existing-account signup collisions share the same generic message as other signup failures");
  assert.match(actions, /p_address: details\.address/);
  assert.match(actions, /p_legal_name: details\.legalName/);
  assert.match(actions, /p_employer_registration_number: details\.employerRegistrationNumber/);
  assert.match(actions, /p_taxpayer_type: details\.taxpayerType/);
  assert.match(actions, /await setActiveMembershipCookie\(created\.membership_id\)/);
  assert.match(actions, /if \(redirectTo\) redirect\(redirectTo\)/);
  assert.match(actions, /fieldErrors: companyRegistrationFieldErrors\(parsed\.error\.issues\)/);
  assert.match(actions, /fieldErrors: \{ rfc:/);
  assert.match(actions, /logCompanyCreationFailure\("rpc", error\.code\)/);
  assert.doesNotMatch(actions, /user_id\s*:\s*parsed|p_user_id|role\s*:\s*["']owner["']/);
  assert.doesNotMatch(actions, /console\.error\([^\n]*(?:error\.message|parsed\.data|formData|email|rfc)/i);
  assert.match(diagnostics, /console\.error\("company_creation_failed", \{ phase, code: safeCode \}\)/);
  assert.doesNotMatch(diagnostics, /message|email|rfc|token|payload/i);
  assert.doesNotMatch(actions, /resendOwnerConfirmation|auth\.resend/);
  assert.doesNotMatch(actions, /emailRedirectTo/);
  assert.match(form, /iniciarás sesión automáticamente/);
  assert.match(form, /No necesitas confirmar tu correo/);
  assert.match(form, /¿A nombre de quién opera el negocio\?/);
  assert.match(form, /Persona física con actividad empresarial/);
  assert.match(form, /Persona moral/);
  assert.match(form, /noValidate onSubmit/);
  assert.match(form, /schema\.safeParse\(Object\.fromEntries/);
  assert.match(form, /validateBeforeSubmit\(event, setClientErrors, \(\) => setDismissedErrors\(\{\}\), companyDetailsSchema\)/);
  assert.match(form, /validateBeforeSubmit\(event, setClientErrors, \(\) => setDismissedErrors\(\{\}\), ownerRegistrationSchema\)/);
  assert.match(form, /aria-describedby=\{inputDescription\("rfc", errors\.rfc\)\}/);
  assert.match(form, /value=\{details\.companyName\}/);
  assert.match(form, /value=\{details\.address\}/);
  assert.match(form, /href="\/seleccionar-empresa" prefetch=\{false\}[^>]*>Volver a mis empresas y roles/);
  assert.match(form, /href="\/login\?next=%2Fcrear-empresa"[^>]*>Ya tengo una cuenta · Iniciar sesión/);
  const authenticatedForm = form.slice(form.indexOf("export function FirstCompanyCompletionForm"));
  assert.doesNotMatch(authenticatedForm, /name="(?:email|password|confirmation)"/);
  assert.match(form, /no su vigencia ante el SAT/);
  assert.match(cookiePreference, /from "\.\/session-cookie-policy"/);
  assert.match(cookiePolicy, /REMEMBER_SESSION_MAX_AGE_SECONDS\s*=\s*30\s*\*\s*24\s*\*\s*60\s*\*\s*60/);
  assert.match(cookiePolicy, /maxAge:\s*REMEMBER_SESSION_MAX_AGE_SECONDS/);
  assert.match(authConfig, /^jwt_expiry = 3600$/m);
  assert.match(form, /Razón social \*[\s\S]*?<input id="legalName" name="legalName"[^>]*required/);
  assert.match(adminShell, /href="\/crear-empresa"/);
  assert.doesNotMatch(adminShell, /createCompanyOpen|createCompany\(|name="legalName"/);
  assert.match(companySettings, /Razón social \*<input name="legalName" required/);
});
