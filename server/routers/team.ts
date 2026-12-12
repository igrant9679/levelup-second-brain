import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import { storagePut } from "../storage";
import * as db from "../db";
import { users } from "../../drizzle/schema";
import { eq } from "drizzle-orm";
import { assertOwner, isOwner } from "../_core/ownerGuard";
import { canOverride } from "../_core/access";
import { assertSameWorkspace } from "../_core/workspace";
import { sniffImageType } from "./userProfile";

export const teamRouter = router({
  /**
   * List the real workspace members (accounts) so any member can assign work to
   * teammates — including invited users like new hires that aren't in the local
   * D.teams blob. Available to all signed-in members; returns minimal fields.
   */
  listMembers: protectedProcedure.query(async ({ ctx }) => {
    // The members of THIS workspace only (-278) — it used to be every account.
    const list: any[] = (ctx.user as any).workspaceId === undefined ? await db.adminListAllUsers() : await db.listWorkspaceUsers(ctx.user as any);
    const out = [];
    for (const u of list) {
      // owner flag (-253): the Team page's role control never offers to change the owner
      const full = await db.getUserById(u.id);
      out.push({ id: u.id, name: u.name, email: u.email, role: u.role, photo: (full as any)?.photo ?? null, owner: full ? await isOwner(full as any) : false, lastSignedIn: u.lastSignedIn ? new Date(u.lastSignedIn).toISOString() : null });
    }
    return out;
  }),

  /**
   * Grant or revoke admin (-253). Owner only. Teammates are ordinary members
   * unless the owner makes them admins here, and admin never reaches the
   * owner's own data (canOverride in _core/access.ts). The owner's own role is
   * not changed here.
   */
  setRole: protectedProcedure
    .input(z.object({ userId: z.number().int(), role: z.enum(["user", "admin"]) }))
    .mutation(async ({ ctx, input }) => {
      await assertOwner(ctx.user);
      await assertSameWorkspace(ctx.user as any, input.userId);
      const target = await db.getUserById(input.userId);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "No such member." });
      if (await isOwner(target as any)) throw new TRPCError({ code: "BAD_REQUEST", message: "The workspace owner keeps full access." });
      const dbi = await db.getDb();
      if (!dbi) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB unavailable" });
      await dbi.update(users).set({ role: input.role }).where(eq(users.id, input.userId));
      return { ok: true as const, userId: input.userId, role: input.role };
    }),

  /**
   * Email a teammate a password reset link (-320). Owner only, and only for a
   * member of the owner's own workspace (not the owner: they use Profile →
   * Change Password). The link goes to the teammate's own sign-in address and
   * never to the owner, so the owner never sees or chooses the password. It is
   * the same link "Forgot password?" sends, under the same limit (3 an hour per
   * address), and it resets the teammate's login — which every workspace they
   * belong to shares.
   */
  sendPasswordReset: protectedProcedure
    .input(z.object({ userId: z.number().int() }))
    .mutation(async ({ ctx, input }) => {
      await assertOwner(ctx.user);
      if (ctx.user.id === input.userId) throw new TRPCError({ code: "BAD_REQUEST", message: "Change your own password in Settings → Profile." });
      await assertSameWorkspace(ctx.user as any, input.userId);
      const target = await db.getUserById(input.userId);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "No such member." });
      if (await isOwner(target as any)) throw new TRPCError({ code: "BAD_REQUEST", message: "The workspace owner changes their password in Settings → Profile." });
      const login: any = (await db.getAccountRow(target as any)) || target;
      const email = String(login.email || "").toLowerCase().trim();
      if (!email) throw new TRPCError({ code: "BAD_REQUEST", message: "This member has no email address to send a link to." });
      const { rlHit } = await import("../_core/rateLimit");
      if (!(await rlHit("reset:e:" + email, 3, 3600_000))) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Three reset links already went to this address in the last hour. Wait an hour, or ask them to use the newest one." });
      }
      const { issuePasswordReset } = await import("./emailAuth");
      const sent = await issuePasswordReset(
        { id: login.id, email, name: login.name || target.name },
        { sentBy: (ctx.user as any).name || null, workspaceId: (ctx.user as any).workspaceId ?? null },
      );
      return { sent, email };
    }),

  /**
   * The one photo of a member that everyone in the workspace sees (-331), or
   * null to take it away. Your own, or anybody's when you own the workspace.
   * The file is private to the workspace like any other upload.
   */
  setPhoto: protectedProcedure
    .input(z.object({ userId: z.number().int(), dataUrl: z.string().max(7_000_000).nullable() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id !== input.userId) {
        await assertOwner(ctx.user);
        await assertSameWorkspace(ctx.user as any, input.userId);
      }
      let photo: string | null = null;
      if (input.dataUrl !== null) {
        const buffer = Buffer.from(input.dataUrl.replace(/^data:[^;]+;base64,/, ""), "base64");
        const type = sniffImageType(buffer);
        if (!type) throw new TRPCError({ code: "BAD_REQUEST", message: "Please choose a PNG, JPEG, WebP or GIF image." });
        photo = (await storagePut(`team-photos/${input.userId}-${Date.now()}.${type.split("/")[1].replace("jpeg", "jpg")}`, buffer, type)).url;
      }
      const dbi = await db.getDb();
      if (!dbi) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB unavailable" });
      await dbi.update(users).set({ photo }).where(eq(users.id, input.userId));
      return { photo };
    }),

  /**
   * A picture for a name in the caller's own list that has no account (D.teams).
   * Members' photos go through setPhoto.
   */
  uploadMemberAvatar: protectedProcedure
    .input(
      z.object({
        memberId: z.number(),
        dataUrl: z.string().min(1),
        mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "image/gif"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { memberId, dataUrl, mimeType } = input;

      // Strip the data URL prefix to get raw base64
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, "");
      const buffer = Buffer.from(base64, "base64");

      // Validate size: max 5MB
      if (buffer.byteLength > 5 * 1024 * 1024) {
        throw new Error("Avatar image must be under 5 MB");
      }

      const ext = mimeType.split("/")[1] ?? "jpg";
      // Keyed by the uploader (-253): one member could overwrite another
      // member's picture by choosing their id.
      const key = `team-avatars/u${ctx.user.id}/member-${memberId}-${Date.now()}.${ext}`;

      const { url } = await storagePut(key, buffer, mimeType);
      return { url };
    }),

  /**
   * Delete a team member by user ID.
   * Cannot delete yourself or the platform owner.
   */
  deleteMember: protectedProcedure
    .input(z.object({ userId: z.number().int() }))
    .mutation(async ({ ctx, input }) => {
      // Prevent self-deletion
      if (ctx.user.id === input.userId) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'You cannot delete your own account.' });
      }
      // Only the owner, or an admin the owner granted, may remove another
      // account — and never the owner's (-253).
      if (!(await canOverride(ctx.user as any, input.userId))) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Only the workspace owner can remove members.' });
      }
      const targetUser = await db.getUserById(input.userId);
      if (targetUser) {
        if (await isOwner(targetUser as any)) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'The workspace owner cannot be removed.' });
        }
        // Ends the membership in THIS workspace; a login that is also in
        // other workspaces keeps those (db.removeWorkspaceMember).
        if ((targetUser as any).workspaceId === undefined) await db.deleteTeamMember(input.userId); // no workspace model (older tests)
        else {
          await db.removeWorkspaceMember(input.userId);
          // a per-seat subscription follows the head count (-279; never throws)
          void (await import('../_core/billing')).syncSeats(Number((targetUser as any).workspaceId));
        }
      }
      // If user doesn't exist in DB (e.g. local-only team member), still return success
      // so the frontend can remove them from the local team data
      return { success: true };
    }),
});
