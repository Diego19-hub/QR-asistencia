export type AttendanceHistoryCursorContext = {
  companyId: string;
  from: string;
  to: string;
  branchId: string | null;
  employeeId: string | null;
  employeeStatus: "all" | "active" | "inactive";
  period: string;
  status: string;
  pageSize: number;
};

export type AttendanceHistoryPosition = { localWorkDate: string; id: string };

type EncodedCursor = AttendanceHistoryCursorContext & AttendanceHistoryPosition;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function encodeAttendanceHistoryCursor(position: AttendanceHistoryPosition, context: AttendanceHistoryCursorContext) {
  return Buffer.from(JSON.stringify({ ...context, ...position } satisfies EncodedCursor)).toString("base64url");
}

export function decodeAttendanceHistoryCursor(token: string, expected: Partial<AttendanceHistoryCursorContext>): (AttendanceHistoryPosition & { context: AttendanceHistoryCursorContext }) | null {
  if (!token || token.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as Partial<EncodedCursor>;
    const date = decoded.localWorkDate;
    if (typeof date !== "string" || !datePattern.test(date) || !isCalendarDate(date)
      || typeof decoded.id !== "string" || !uuidPattern.test(decoded.id)) return null;
    if (typeof decoded.companyId !== "string" || !uuidPattern.test(decoded.companyId)
      || typeof decoded.from !== "string" || !datePattern.test(decoded.from) || !isCalendarDate(decoded.from)
      || typeof decoded.to !== "string" || !datePattern.test(decoded.to) || !isCalendarDate(decoded.to)
      || !(decoded.branchId === null || (typeof decoded.branchId === "string" && uuidPattern.test(decoded.branchId)))
      || !(decoded.employeeId === null || (typeof decoded.employeeId === "string" && uuidPattern.test(decoded.employeeId)))
      || !(decoded.employeeStatus === "all" || decoded.employeeStatus === "active" || decoded.employeeStatus === "inactive")
      || typeof decoded.period !== "string" || typeof decoded.status !== "string"
      || typeof decoded.pageSize !== "number" || !Number.isInteger(decoded.pageSize)) return null;
    for (const key of Object.keys(expected) as (keyof AttendanceHistoryCursorContext)[]) {
      if (decoded[key] !== expected[key]) return null;
    }
    return {
      localWorkDate: date,
      id: decoded.id,
      context: {
        companyId: decoded.companyId,
        from: decoded.from,
        to: decoded.to,
        branchId: decoded.branchId,
        employeeId: decoded.employeeId,
        employeeStatus: decoded.employeeStatus,
        period: decoded.period,
        status: decoded.status,
        pageSize: decoded.pageSize,
      },
    };
  } catch {
    return null;
  }
}

function isCalendarDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
