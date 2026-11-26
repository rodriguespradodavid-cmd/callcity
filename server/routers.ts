import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { chatMessages, chatSessions, conversationMembers, conversations } from "../drizzle/schema";
import { getActiveChatCount, getActiveChatPeople, getChatSessionByToken, getConversationsForNickname, getDb, getRecentChatMessages, isConversationMember } from "./db";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";

const SESSION_STALE_MS = 10 * 60 * 1000;
const nicknameRule = z.string().trim().min(2, "O nickname precisa de pelo menos 2 caracteres.").max(20, "O nickname pode ter no máximo 20 caracteres.").regex(/^[\p{L}\p{N}_.-]+$/u, "Use apenas letras, números, ponto, hífen ou underscore.");
const tokenRule = z.string().min(16).max(96);
const conversationIdRule = z.number().int().positive();

const requireChatSession = async (clientToken: string) => {
  const session = await getChatSessionByToken(clientToken);
  if (!session || !session.active || session.lastSeenAt.getTime() < Date.now() - SESSION_STALE_MS) throw new TRPCError({ code: "UNAUTHORIZED", message: "A sessão expirou. Entra novamente na Call City." });
  return session;
};

const requireMembership = async (clientToken: string, conversationId: number) => {
  const session = await requireChatSession(clientToken);
  if (!(await isConversationMember(conversationId, session.nickname))) throw new TRPCError({ code: "FORBIDDEN", message: "Esta conversa não está disponível para o teu nickname." });
  return session;
};

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => { const cookieOptions = getSessionCookieOptions(ctx.req); ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 }); return { success: true } as const; }),
  }),
  chat: router({
    join: publicProcedure.input(z.object({ nickname: nicknameRule, clientToken: tokenRule })).mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "O serviço está temporariamente indisponível." });
      const nickname = input.nickname.trim();
      const now = new Date();
      const existing = await db.select().from(chatSessions).where(eq(chatSessions.nickname, nickname)).limit(1);
      const record = existing[0];
      if (record && record.active && record.clientToken !== input.clientToken && record.lastSeenAt.getTime() >= Date.now() - SESSION_STALE_MS) throw new TRPCError({ code: "CONFLICT", message: "Esse nickname já está em uso. Escolhe outro." });
      if (record) {
        await db.update(chatSessions).set({ clientToken: input.clientToken, active: 1, lastSeenAt: now }).where(eq(chatSessions.id, record.id));
        return { nickname, clientToken: input.clientToken };
      }
      await db.insert(chatSessions).values({ nickname, clientToken: input.clientToken, active: 1, lastSeenAt: now });
      return { nickname, clientToken: input.clientToken };
    }),
    conversations: publicProcedure.input(z.object({ clientToken: tokenRule })).query(async ({ input }) => {
      const session = await requireChatSession(input.clientToken);
      return getConversationsForNickname(session.nickname);
    }),
    activePeople: publicProcedure.input(z.object({ clientToken: tokenRule })).query(async ({ input }) => {
      const session = await requireChatSession(input.clientToken);
      return getActiveChatPeople(new Date(Date.now() - SESSION_STALE_MS), session.nickname);
    }),
    createConversation: publicProcedure.input(z.object({ clientToken: tokenRule, kind: z.enum(["direct", "group"]), members: z.array(nicknameRule).min(1).max(20), title: z.string().trim().max(50).optional() })).mutation(async ({ input }) => {
      const session = await requireChatSession(input.clientToken);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "O serviço está temporariamente indisponível." });
      const members = Array.from(new Set([session.nickname, ...input.members.map(member => member.trim())]));
      if (members.length < 2) throw new TRPCError({ code: "BAD_REQUEST", message: "Adiciona pelo menos outra pessoa à conversa." });
      if (input.kind === "direct" && members.length !== 2) throw new TRPCError({ code: "BAD_REQUEST", message: "Uma conversa direta precisa de um único nickname." });
      if (input.kind === "direct") {
        const existing = await getConversationsForNickname(session.nickname);
        const match = existing.find(conversation => conversation.kind === "direct" && conversation.members.length === 2 && conversation.members.includes(members[1]));
        if (match) return { id: match.id };
      }
      const title = input.kind === "group" ? (input.title?.trim() || `Grupo · ${members.length}`) : null;
      const result = await db.insert(conversations).values({ kind: input.kind, title, createdByNickname: session.nickname }).$returningId();
      const conversationId = result[0]?.id;
      if (!conversationId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível criar a conversa." });
      await db.insert(conversationMembers).values(members.map(nickname => ({ conversationId, nickname })));
      return { id: conversationId };
    }),
    messages: publicProcedure.input(z.object({ clientToken: tokenRule, conversationId: conversationIdRule })).query(async ({ input }) => {
      await requireMembership(input.clientToken, input.conversationId);
      return getRecentChatMessages(input.conversationId);
    }),
    send: publicProcedure.input(z.object({ clientToken: tokenRule, conversationId: conversationIdRule, body: z.string().trim().min(1, "Escreve uma mensagem.").max(500, "A mensagem pode ter no máximo 500 caracteres.") })).mutation(async ({ input }) => {
      const session = await requireMembership(input.clientToken, input.conversationId);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "O serviço está temporariamente indisponível." });
      const now = new Date();
      await db.insert(chatMessages).values({ conversationId: input.conversationId, sessionId: session.id, nickname: session.nickname, body: input.body.trim(), createdAt: now });
      await db.update(conversations).set({ updatedAt: now }).where(eq(conversations.id, input.conversationId));
      await db.update(chatSessions).set({ active: 1, lastSeenAt: now }).where(eq(chatSessions.id, session.id));
      return { sent: true } as const;
    }),
    heartbeat: publicProcedure.input(z.object({ clientToken: tokenRule })).mutation(async ({ input }) => {
      const session = await getChatSessionByToken(input.clientToken);
      const db = await getDb();
      if (!session || !db) return { active: false } as const;
      await db.update(chatSessions).set({ active: 1, lastSeenAt: new Date() }).where(eq(chatSessions.id, session.id));
      return { active: true } as const;
    }),
    leave: publicProcedure.input(z.object({ clientToken: tokenRule })).mutation(async ({ input }) => {
      const db = await getDb();
      if (db) await db.update(chatSessions).set({ active: 0, lastSeenAt: new Date() }).where(eq(chatSessions.clientToken, input.clientToken));
      return { left: true } as const;
    }),
    stats: publicProcedure.query(async () => ({ activeCount: await getActiveChatCount(new Date(Date.now() - SESSION_STALE_MS)) })),
  }),
});

export type AppRouter = typeof appRouter;
