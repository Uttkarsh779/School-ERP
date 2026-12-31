import { randomInt } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../../config/prisma";
import { Role } from "../../generated/prisma/enums";
import { schoolName, testRouting } from "../../config/messaging";
import { httpError } from "../../utils/httpError";
import { hashPassword } from "../../utils/password";
import { sendMail } from "../../utils/mailer";
import { maskPhone, normalizePhone, sendSms } from "../../utils/sms";
import { validateNewPassword } from "../profile/service";
import { signOutEverywhere } from "./tokens";
import { findStaffUserByMobile } from "./service";

// Forgot password, without the school office:
//   Staff / Admin  -> 6-digit code to the account's email.
//   Students       -> 6-digit code by SMS to the student's mobile on file (parents use the
//                     student's login, so the father's / mother's number is the fallback).
// While OTP_TEST_EMAIL / OTP_TEST_PHONE are set, every code goes there instead (testing).

export type ResetMode = "staff" | "family";

const CODE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_SEC = 60;

const maskEmail = (email: string) => {
  const [name, domain] = email.split("@");
  if (!domain) return "***";
  return `${name.slice(0, 2)}${"*".repeat(Math.max(1, name.length - 2))}@${domain}`;
};

type Target = { userId: number; name: string; channel: "EMAIL" | "SMS"; to: string | null };

// Finds the account the person is resetting and where the code would go. Mirrors login:
// staff sign in with email or mobile; students with admission number (or email).
const resolveTarget = async (identifierRaw: unknown, mode: unknown): Promise<Target | null> => {
  const identifier = typeof identifierRaw === "string" ? identifierRaw.trim() : "";
  if (!identifier) throw httpError(400, mode === "staff" ? "Enter your email or mobile number" : "Enter your admission number");
  if (mode !== "staff" && mode !== "family") throw httpError(400, "Choose Student or Staff / Admin");

  if (mode === "staff") {
    // By email, or by the mobile number on the staff record (the code then goes by SMS).
    const byMobile = await findStaffUserByMobile(identifier);
    const user =
      byMobile?.user ??
      (await prisma.user.findUnique({ where: { email: identifier } })) ??
      (await prisma.user.findFirst({ where: { email: { equals: identifier, mode: "insensitive" } } }));
    if (!user || !user.isActive || user.role === Role.STUDENT) return null;
    // A staff member with no real email yet (made-up @school.internal address) gets the code by SMS.
    if (byMobile || user.email.endsWith("@school.internal")) {
      const staff = byMobile ?? (await prisma.staff.findUnique({ where: { userId: user.id } }));
      return { userId: user.id, name: user.name, channel: "SMS", to: normalizePhone(staff?.contact) ?? null };
    }
    return { userId: user.id, name: user.name, channel: "EMAIL", to: user.email };
  }

  const student =
    (await prisma.student.findUnique({ where: { admissionNo: identifier }, include: { user: true } })) ??
    (await prisma.student.findFirst({
      where: { OR: [{ admissionNo: { equals: identifier, mode: "insensitive" } }, { user: { email: { equals: identifier, mode: "insensitive" } } }] },
      include: { user: true },
    }));
  const user = student?.user;
  if (!student || !user || !user.isActive || user.role !== Role.STUDENT) return null;
  const phone = [student.contactNumber, student.fatherContact, student.motherContact].map((p) => normalizePhone(p)).find(Boolean) ?? null;
  return { userId: user.id, name: student.name, channel: "SMS", to: phone };
};

const deliver = async (target: Target, code: string) => {
  const school = schoolName();
  const test = testRouting();
  if (target.channel === "EMAIL") {
    const to = test.email || target.to!;
    const text =
      `${school}\n\n` +
      `Hi ${target.name},\n\n` +
      `Use this code to reset your password:\n\n` +
      `${code}\n\n` +
      `This code expires in ${CODE_TTL_MIN} minutes.\n` +
      `If you didn't request this, you can ignore this email.\n\n` +
      `${school} · Do not reply to this email.` +
      (test.email ? `\n\n[Test mode: meant for ${target.to}]` : "");

    const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px 16px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:28px;">
            <tr>
              <td style="font-size:15px;font-weight:700;color:#111827;padding-bottom:18px;border-bottom:1px solid #f1f5f9;">
                ${escapeHtml(school)}
              </td>
            </tr>
            <tr>
              <td style="padding-top:20px;font-size:14px;line-height:1.6;color:#374151;">
                <p style="margin:0 0 12px;">Hi ${escapeHtml(target.name)},</p>
                <p style="margin:0 0 16px;">Use this code to reset your password:</p>
                <div style="background:#f3f4f6;border-radius:6px;padding:14px;text-align:center;font-family:'Courier New',Courier,monospace;font-size:28px;font-weight:700;letter-spacing:6px;color:#111827;margin:0 0 16px;">
                  ${code}
                </div>
                <p style="margin:0 0 8px;font-size:13px;color:#6b7280;">This code expires in ${CODE_TTL_MIN} minutes.</p>
                <p style="margin:0;font-size:13px;color:#6b7280;">If you didn't request this, you can safely ignore this email.</p>
                ${test.email ? `<p style="margin:12px 0 0;font-size:12px;color:#9ca3af;">[Test mode: meant for ${escapeHtml(target.to!)}]</p>` : ""}
              </td>
            </tr>
            <tr>
              <td style="padding-top:20px;margin-top:20px;border-top:1px solid #f1f5f9;font-size:12px;color:#9ca3af;">
                ${escapeHtml(school)} &middot; Do not reply to this email.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

    await sendMail({ to, subject: `${school}: Password reset code`, text, html });
    return maskEmail(to);
  }
  const to = normalizePhone(test.phone) || target.to!;
  await sendSms(to, `${code} is your ${school} password reset code. It expires in ${CODE_TTL_MIN} minutes. Don't share it with anyone.`, code);
  return maskPhone(to);
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// The reply is the same whether or not the account exists, so this can't be used to find out
// which emails / admission numbers are registered.
export const requestPasswordReset = async (identifier: unknown, mode: unknown): Promise<void> => {
  const target = await resolveTarget(identifier, mode);
  if (!target) return;
  if (!target.to && !(target.channel === "SMS" && testRouting().phone)) {
    console.warn(`[PasswordReset] user ${target.userId} has no ${target.channel === "SMS" ? "mobile number" : "email"} on file`);
    return;
  }

  const last = await prisma.passwordReset.findFirst({ where: { userId: target.userId }, orderBy: { createdAt: "desc" } });
  if (last && Date.now() - last.createdAt.getTime() < RESEND_COOLDOWN_SEC * 1000) return;

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  let destination: string;
  try {
    destination = await deliver(target, code);
  } catch (err) {
    console.error(`[PasswordReset] sending ${target.channel} code to user ${target.userId} failed:`, err);
    throw httpError(502, "The code couldn't be sent right now. Please try again in a few minutes, or contact the school office.");
  }
  await prisma.$transaction([
    // Only the newest code works.
    prisma.passwordReset.updateMany({ where: { userId: target.userId, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.passwordReset.create({
      data: {
        userId: target.userId,
        channel: target.channel,
        destination,
        codeHash: await bcrypt.hash(code, 10),
        expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60 * 1000),
      },
    }),
  ]);
};

export const resetPasswordWithCode = async (identifier: unknown, mode: unknown, codeRaw: unknown, newPassword: unknown): Promise<void> => {
  const code = typeof codeRaw === "string" ? codeRaw.replace(/\s/g, "") : "";
  if (!/^\d{6}$/.test(code)) throw httpError(400, "Enter the 6-digit code");
  validateNewPassword(newPassword);

  const invalid = httpError(400, "This code is wrong or has expired. Ask for a new one.");
  const target = await resolveTarget(identifier, mode);
  if (!target) throw invalid;

  const reset = await prisma.passwordReset.findFirst({
    where: { userId: target.userId, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!reset || reset.attempts >= MAX_ATTEMPTS) throw invalid;

  if (!(await bcrypt.compare(code, reset.codeHash))) {
    const attempts = reset.attempts + 1;
    await prisma.passwordReset.update({
      where: { id: reset.id },
      data: { attempts, ...(attempts >= MAX_ATTEMPTS ? { usedAt: new Date() } : {}) },
    });
    const left = MAX_ATTEMPTS - attempts;
    throw httpError(400, left > 0 ? `Wrong code. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong codes. Ask for a new one.");
  }

  const passwordHash = await hashPassword(newPassword as string);
  // Claim the code first so two requests with the same code can't both succeed.
  const claimed = await prisma.passwordReset.updateMany({ where: { id: reset.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count !== 1) throw invalid;
  await prisma.user.update({ where: { id: target.userId }, data: { passwordHash, ...signOutEverywhere } });
};
