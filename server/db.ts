import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { chatMessages, chatSessions, conversationMembers, conversations, InsertUser, users } from "../drizzle/schema";
import { ENV } from "./_core/env";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try { _db = drizzle(process.env.DATABASE_URL); }
    catch (error) { console.warn("[Database] Failed to connect:", error); _db = null; }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};
  const textFields = ["name", "email", "loginMethod"] as const;
  for (const field of textFields) {
    if (user[field] !== undefined) { values[field] = user[field] ?? null; updateSet[field] = user[field] ?? null; }
  }
  if (user.lastSignedIn !== undefined) { values.lastSignedIn = user.lastSignedIn; updateSet.lastSignedIn = user.lastSignedIn; }
  if (user.role !== undefined) { values.role = user.role; updateSet.role = user.role; }
  else if (user.openId === ENV.ownerOpenId) { values.role = "admin"; updateSet.role = "admin"; }
  values.lastSignedIn ??= new Date();
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}

export async function getChatSessionByToken(clientToken: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(chatSessions).where(eq(chatSessions.clientToken, clientToken)).limit(1);
  return result[0];
}

export async function getRecentChatMessages(conversationId: number, limit = 100) {
  const db = await getDb();
  if (!db) return [];
  const result = await db.select().from(chatMessages).where(eq(chatMessages.conversationId, conversationId)).orderBy(desc(chatMessages.createdAt), desc(chatMessages.id)).limit(limit);
  return result.reverse();
}

export async function getConversationsForNickname(nickname: string) {
  const db = await getDb();
  if (!db) return [];
  const membershipRows = await db.select({ conversationId: conversationMembers.conversationId }).from(conversationMembers).where(eq(conversationMembers.nickname, nickname));
  const ids = membershipRows.map(row => row.conversationId);
  if (!ids.length) return [];
  const rows = await db.select().from(conversations).where(inArray(conversations.id, ids)).orderBy(desc(conversations.updatedAt));
  return Promise.all(rows.map(async conversation => {
    const members = await db.select({ nickname: conversationMembers.nickname }).from(conversationMembers).where(eq(conversationMembers.conversationId, conversation.id));
    const last = await db.select({ body: chatMessages.body, nickname: chatMessages.nickname, createdAt: chatMessages.createdAt }).from(chatMessages).where(eq(chatMessages.conversationId, conversation.id)).orderBy(desc(chatMessages.createdAt), desc(chatMessages.id)).limit(1);
    return { ...conversation, members: members.map(member => member.nickname), lastMessage: last[0] ?? null };
  }));
}

export async function isConversationMember(conversationId: number, nickname: string) {
  const db = await getDb();
  if (!db) return false;
  const result = await db.select({ id: conversationMembers.id }).from(conversationMembers).where(and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.nickname, nickname))).limit(1);
  return Boolean(result[0]);
}

export async function getActiveChatCount(staleBefore: Date) {
  const db = await getDb();
  if (!db) return 0;
  const result = await db.select({ id: chatSessions.id }).from(chatSessions).where(and(eq(chatSessions.active, 1), gt(chatSessions.lastSeenAt, staleBefore)));
  return result.length;
}

export async function getActiveChatPeople(staleBefore: Date, excludeNickname: string) {
  const db = await getDb();
  if (!db) return [];
  return db.select({ nickname: chatSessions.nickname }).from(chatSessions).where(and(eq(chatSessions.active, 1), gt(chatSessions.lastSeenAt, staleBefore), /* drizzle predicate kept explicit for MySQL */ gt(chatSessions.id, 0))).then(rows => rows.filter(row => row.nickname !== excludeNickname));
}
