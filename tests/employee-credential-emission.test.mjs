import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const component = await readFile(new URL("../src/components/employees/employee-credentials.tsx", import.meta.url), "utf8");
const route = await readFile(new URL("../src/app/api/employees/[id]/qr/route.ts", import.meta.url), "utf8");
const credentialRoute = await readFile(new URL("../src/app/api/employee/credential/route.ts", import.meta.url), "utf8");
const portal = await readFile(new URL("../src/app/api/employee/portal/route.ts", import.meta.url), "utf8");
const employeePortal = await readFile(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
const exportCard = await readFile(new URL("../src/components/employees/credential-card-export.tsx", import.meta.url), "utf8");
const issuanceMigration = await readFile(new URL("../supabase/migrations/20261107220000_employee_self_service_qr_display.sql", import.meta.url), "utf8");
const revocationMigration = await readFile(new URL("../supabase/migrations/20261107230000_optional_attendance_pin_and_recoverable_qr.sql", import.meta.url), "utf8");
const recoveryMigration = await readFile(new URL("../supabase/migrations/20261110011000_admin_employee_qr_credential_recovery.sql", import.meta.url), "utf8");
const credentialMigration = await readFile(new URL("../supabase/migrations/20261011182937_employee_qr_credentials.sql", import.meta.url), "utf8");
const scannerMigration = await readFile(new URL("../supabase/migrations/20261206001000_attendance_correction_agreement_projection.sql", import.meta.url), "utf8");

test("emission confirms that regenerating invalidates the prior QR", () => {
  assert.match(component, /El código anterior dejará de funcionar inmediatamente/);
});

test("issued QR is rendered as an employee credential with all delivery actions", () => {
  assert.match(component, /<CredentialCardExport qrDataUrl=\{qrDataUrl\} getActiveQrDataUrl=\{getActiveQrDataUrl\} employeeName=/);
  assert.match(employeePortal, /<CredentialCardExport qrDataUrl=\{credentialQr\.dataUrl\} getActiveQrDataUrl=/);
  assert.match(exportCard, /Descargar PNG/);
  assert.match(exportCard, /Descargar PDF/);
  assert.match(exportCard, /Imprimir/);
  assert.match(exportCard, /Guarda una copia digital en PNG o PDF, o imprime la tarjeta/);
  assert.match(exportCard, /employeeNumber/);
  assert.match(exportCard, /companyName/);
  assert.match(exportCard, /CARD_WIDTH = 1500/);
  assert.match(exportCard, /CARD_HEIGHT = 946/);
  assert.match(exportCard, /CARD_SCALE = 1\.25/);
  assert.match(exportCard, /CARD_QR_SIZE = 512 \/ CARD_SCALE/);
  assert.match(exportCard, /context\.scale\(CARD_SCALE, CARD_SCALE\)/);
  assert.match(exportCard, /context\.drawImage\(image, CARD_QR_X, CARD_QR_Y, CARD_QR_SIZE, CARD_QR_SIZE\)/);
  assert.match(exportCard, /85\.6 \/ 25\.4 \* 72/);
  assert.match(exportCard, /54 \/ 25\.4 \* 72/);
  assert.match(exportCard, /@page\{size:85\.6mm 54mm;margin:0\}/);
  assert.match(exportCard, /anchor\.download = `\$\{CARD_FILENAME\}\.\$\{extension\}`/);
  assert.doesNotMatch(exportCard, /employeeNumber.*download|employeeName.*download|token.*filename/i);
});

test("closing or revoking removes the shared export card with the in-memory QR", () => {
  assert.match(component, /function closeQr\(\) \{ setQrDataUrl\(""\); \}/);
  assert.match(component, /setQrDataUrl\(""\); setNotice\("QR revocado/);
  assert.doesNotMatch(component, /credentialCardUrl/);
});

test("admin issuance stores only a digest and authenticated ciphertext, returning the token once", () => {
  const getHandler = route.match(/export async function GET\([\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(getHandler);
  assert.match(getHandler, /get_employee_credential_status/);
  assert.doesNotMatch(getHandler, /token\s*:/);
  assert.match(route, /createHash\("sha256"\)\.update\(rawToken/);
  assert.match(route, /issue_employee_qr_token_with_ciphertext/);
  assert.match(route, /p_token_hash_hex: tokenHash/);
  assert.match(route, /p_encrypted_token: encryptedToken/);
  assert.match(route, /credential: data, token: rawToken/);
  assert.match(route, /Cache-Control.*no-store, private/);
  assert.match(route, /parseEmployeeQrEncryptionKey\(process\.env\.QR_CREDENTIAL_ENCRYPTION_KEY\)/);
  assert.match(route, /No se puede recuperar la credencial en este momento/);
  assert.doesNotMatch(route.match(/function encryptionKeyError\(\)[\s\S]*?\n}/)?.[0] ?? "", /QR_CREDENTIAL_ENCRYPTION_KEY|hexadecimales|32 bytes/);
  assert.match(route, /decryptEmployeeQrToken\(credential\.encryptedToken, encryptionKey, result\.scope\.company\.companyId, id\)/);
  assert.match(route, /get_employee_qr_credential_envelope/);
  assert.match(route, /credential_recovery_required/);
  assert.doesNotMatch(route, /console\.(?:log|error|warn)/);
});

test("physical QR issuance and attendance lookup do not require an employee account or contact details", () => {
  const issueFunction = credentialMigration.match(/create or replace function public\.issue_employee_qr_token\([\s\S]*?end \$\$;/)?.[0] ?? "";
  const scannerLookup = scannerMigration.match(/create or replace function public\.scan_employee_attendance\([\s\S]*?select q\.employee_id into emp[\s\S]*?;/)?.[0] ?? "";
  assert.ok(issueFunction);
  assert.ok(scannerLookup);
  assert.match(issueFunction, /e\.company_id=p_company_id and e\.id=p_employee_id/);
  assert.doesNotMatch(issueFunction, /auth_user_id|email|phone/i);
  assert.match(scannerLookup, /join public\.employees e on e\.id=q\.employee_id[\s\S]*?e\.company_id=p_company_id[\s\S]*?e\.active/);
  assert.doesNotMatch(scannerLookup, /auth_user_id|email|phone/i);
});

test("admin can show an existing QR repeatedly without issuing or replacing it", () => {
  const recovery = route.match(/if \(parsedPayload\.data\.action === "recover"\) \{[\s\S]*?\n  \}/)?.[0] ?? "";
  assert.ok(recovery);
  assert.match(recovery, /get_employee_qr_credential_envelope/);
  assert.match(recovery, /decryptEmployeeQrToken/);
  assert.match(recovery, /credential: \{ qrStatus: "active", issuedAt: credential\.issuedAt \?\? null \}, token: rawToken/);
  assert.doesNotMatch(recovery, /rpc\("(?:issue|revoke)_employee_qr_token|\b(?:INSERT|UPDATE)\b/i);
  assert.match(component, /onClick=\{\(\) => void recover\(\)\}[^>]*>.*Mostrar QR/s);
  assert.match(component, /Consulta(ro|r) no cambia la credencial\.|La credencial no se regeneró ni cambió/);
  assert.match(component, /Usa Mostrar QR para volver a consultarlo sin regenerarlo/);
});

test("legacy hash-only QR is explicitly marked for one-time regeneration", () => {
  assert.match(route, /Este QR se emitió antes de habilitar la recuperación segura\. Regénéralo una vez/);
  assert.match(component, /Los QR antiguos sin copia segura deben regenerarse una vez/);
  assert.match(recoveryMigration, /encrypted_token/);
  assert.match(recoveryMigration, /returns jsonb[\s\S]*?security definer/i);
  assert.match(recoveryMigration, /private\.has_company_permission\(p_company_id, 'employees\.manage'\)/);
  assert.match(recoveryMigration, /m\.role in \('owner', 'admin'\)/);
  assert.match(recoveryMigration, /e\.company_id = p_company_id[\s\S]*?e\.id = p_employee_id/);
  assert.match(recoveryMigration, /encryptedToken[\s\S]*?case when revoked_at_value is null then encrypted_token_value else null end/);
  assert.match(recoveryMigration, /revoke all on function public\.get_employee_qr_credential_envelope\(uuid, uuid\) from public, anon/);
  assert.match(recoveryMigration, /grant execute on function public\.get_employee_qr_credential_envelope\(uuid, uuid\) to authenticated/);
  const recoveryBody = recoveryMigration.split("as $$")[1]?.split("$$;")[0] ?? "";
  assert.doesNotMatch(recoveryBody, /token_hash|rawToken|plaintext/i);
  assert.doesNotMatch(recoveryMigration, /rfc|nss/i);
});

test("employee credential endpoint is self-only, decrypts the canonical RPC result, and is non-cacheable", () => {
  assert.match(credentialRoute, /eq\("auth_user_id", auth\.user\.id\)/);
  assert.match(credentialRoute, /eq\("active", true\)/);
  assert.match(credentialRoute, /get_own_employee_credential_status/);
  assert.match(credentialRoute, /decryptEmployeeQrToken\(credential\.encryptedToken, key, employee\.company_id, employee\.id\)/);
  assert.match(credentialRoute, /Cache-Control.*no-store, private/);
  assert.doesNotMatch(credentialRoute, /console\.(?:log|error|warn)/);
  assert.match(employeePortal, /getActiveCredentialQrDataUrl = useCallback/);
  assert.match(employeePortal, /body\.status !== "active" \|\| !body\.token/);
  assert.match(component, /payload\.credential\?\.qrStatus !== "active" \|\| !payload\.token/);
  assert.match(exportCard, /getActiveQrDataUrl \? await getActiveQrDataUrl\(\) : qrDataUrl/);
});

test("portal overview returns status only; QR material is fetched on demand from the self-scoped endpoint", () => {
  assert.match(portal, /get_own_employee_credential_status/);
  assert.match(portal, /status: status\.status/);
  assert.doesNotMatch(portal, /decryptEmployeeQrToken|qrToken\s*,/);
  assert.match(employeePortal, /fetch\(`\/api\/employee\/credential\?employeeId=/);
  assert.match(employeePortal, /response\.status === 401[\s\S]*?router\.replace\(`\/login\?next=/);
  assert.doesNotMatch(employeePortal, /import QRCode from ["']qrcode["']/);
  assert.equal((employeePortal.match(/await import\(["']qrcode["']\)/g) ?? []).length, 2);
  assert.match(employeePortal, /QRCode\.toDataURL\(body\.token/);
  assert.match(employeePortal, /Aún no tienes una credencial activa/);
  assert.match(employeePortal, /Esta credencial está revocada/);
  assert.match(employeePortal, /No podemos mostrar el QR/);
  assert.match(employeePortal, /El supervisor leerá el código para registrar tu asistencia/);
  assert.doesNotMatch(employeePortal, /Mostrar el QR no registra asistencia ni solicita un PIN/);
});

test("main QR migration owns ciphertext storage and issuance; later migration only clears it on revocation", () => {
  assert.match(issuanceMigration, /alter table private\.employee_qr_tokens\s+add column encrypted_token text/i);
  assert.match(issuanceMigration, /public\.issue_employee_qr_token\(p_company_id, p_employee_id, p_token_hash_hex, p_replace\)/);
  assert.match(issuanceMigration, /public\.get_own_employee_credential_status/);
  assert.match(issuanceMigration, /m\.active and m\.role = 'employee'/);
  assert.match(issuanceMigration, /e\.auth_user_id = \(select auth\.uid\(\)\)/);
  assert.match(revocationMigration, /revoked_at = clock_timestamp\(\), encrypted_token = null/);
  assert.doesNotMatch(revocationMigration, /create or replace function public\.(scan_employee_attendance|confirm_employee_attendance|get_own_employee_credential_status)/);
});
