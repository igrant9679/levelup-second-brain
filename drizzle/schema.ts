import { bigint, customType, index, int, mediumtext, mysqlEnum, mysqlTable, primaryKey, text, timestamp, tinyint, unique, varchar } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import { decryptSecret, encryptSecret, openJson, sealJson } from "../server/_core/secrets";

/**
 * A TEXT column holding a secret (audit F25): encrypted on the way into the
 * database and decrypted on the way out (server/_core/secrets.ts), so every
 * drizzle read/write of these columns is transparent to the code using them.
 * Same SQL type as text() — no schema change. Never filter (where) on one:
 * each encryption uses a fresh IV, so equality never matches.
 */
const secretText = customType<{ data: string; driverData: string }>({
  dataType() { return "text"; },
  toDriver(v: string) { return encryptSecret(v); },
  fromDriver(v: string) { return decryptSecret(v); },
});

/**
 * A JSON value stored compressed and encrypted (build -326: what an email says). A value no
 * configured key can open reads back as null.
 */
const sealedJson = customType<{ data: any; driverData: Buffer }>({
  dataType() { return "mediumblob"; },
  toDriver(v: any) { return sealJson(v); },
  fromDriver(v: Buffer) { return openJson(v); },
});

/**
 * Core user table backing auth flow.
 * Extend this file with additional tables as your product grows.
 * Columns use camelCase to match both database fields and generated types.
 */
export const users = mysqlTable("users", {
  /**
   * Surrogate primary key. Auto-incremented numeric value managed by the database.
   * Use this for relations between tables.
   */
  id: int("id").autoincrement().primaryKey(),
  /** Manus OAuth identifier (openId) returned from the OAuth callback. Unique per user. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  passwordHash: varchar("passwordHash", { length: 255 }),
  /** Session revocation (audit F20): a session JWT carries the version it was
   *  issued at (claim tv, missing = 0) and is refused once this moves on.
   *  Bumped by password reset / password set / auth.signOutEverywhere. */
  tokenVersion: int("tokenVersion").default(0).notNull(),
  /**
   * Multi-workspace (migration 0063). A users row is ONE MEMBER of ONE
   * workspace: every table keyed by userId is therefore inside that workspace
   * by construction. No default on purpose — an insert that doesn't say which
   * workspace must fail, never land in somebody else's.
   */
  workspaceId: int("workspaceId").notNull(),
  /**
   * The login this member row belongs to. NULL = this row IS the login (it
   * holds the email, password hash and tokenVersion). A person in several
   * workspaces has one login row plus one extra member row per further
   * workspace, each pointing here. See server/_core/workspace.ts.
   */
  accountId: int("accountId"),
  /** 'operator' = the platform operator (on the login row only). Manages
   *  workspaces; never grants access to a workspace's data. */
  platformRole: varchar("platformRole", { length: 16 }),
  /** The person's photo in this workspace (-331): a private file link only its members can open. team.setPhoto. */
  photo: varchar("photo", { length: 512 }),
}, (t) => ({
  idxWorkspace: index("idx_users_workspace").on(t.workspaceId),
  idxAccount: index("idx_users_account").on(t.accountId),
  // Not UNIQUE on purpose (a duplicate already in prod would fail the
  // migration and stop the app); account creation is serialised instead
  // (GET_LOCK lu_user_create + case-insensitive check, server/_core/dbLock.ts).
  idxEmail: index("idx_users_email").on(t.email),
}));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Workspaces (migration 0063): one per customer (a company or an individual).
 * Members are users rows with this workspaceId; ownerUserId is the owner's
 * member row. Read through server/_core/workspace.ts (cached).
 */
export const workspaces = mysqlTable("workspaces", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  slug: varchar("slug", { length: 64 }).notNull().unique(),
  /** active | suspended | deleted */
  status: varchar("status", { length: 16 }).notNull().default("active"),
  /** The owner's member row (users.id). NULL until an invited owner joins. */
  ownerUserId: int("ownerUserId"),
  /** JSON object of feature flags, e.g. {"atlas":true,"cfLabels":true}. */
  features: text("features"),
  /** JSON: where this workspace's files go ({mode:"platform"|"s3"|"gdrive", …}); credentials inside, so encrypted. */
  storage: secretText("storage"),
  /** JSON: display name / logo used in mail and the app. */
  branding: text("branding"),
  /** JSON: quota overrides set by the operator, e.g. {"ai":8000,"email":500}. */
  quotas: text("quotas"),
  createdBy: int("createdBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  /** Set when the owner or operator deletes the workspace (30-day grace). */
  deletedAt: timestamp("deletedAt"),
});
export type Workspace = typeof workspaces.$inferSelect;
export type InsertWorkspace = typeof workspaces.$inferInsert;

/**
 * Per-workspace settings (migration 0063): the AI keys and provider, the
 * notification sender, the starter layout — everything that used to be one
 * global system_settings row and is a customer's own choice. system_settings
 * keeps only platform-level values (backups, boot flags, push keys).
 */
export const workspaceSettings = mysqlTable("workspace_settings", {
  workspaceId: int("workspaceId").notNull(),
  key: varchar("key", { length: 128 }).notNull(),
  value: text("value").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  pk: primaryKey({ name: "workspace_settings_pk", columns: [t.workspaceId, t.key] }),
}));

/**
 * Billing (migration 0065, build -279). ONE ROW PER BILLED WORKSPACE — a
 * workspace with no row here is not billed at all (never trialled, limited by
 * a plan or locked): every workspace that existed before self-serve sign-up
 * and every one the operator creates by hand. See server/_core/billing.ts.
 */
export const workspaceBilling = mysqlTable("workspace_billing", {
  workspaceId: int("workspaceId").primaryKey(),
  /** A plan key from the platform's billing settings, or "comped". */
  plan: varchar("plan", { length: 32 }).notNull().default("comped"),
  /** comped | trialing | active | past_due | canceled */
  status: varchar("status", { length: 16 }).notNull().default("comped"),
  trialEndsAt: timestamp("trialEndsAt"),
  stripeCustomerId: varchar("stripeCustomerId", { length: 64 }),
  stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 64 }),
  stripeItemId: varchar("stripeItemId", { length: 64 }),
  /** month | year */
  interval: varchar("interval", { length: 8 }),
  seats: int("seats").notNull().default(0),
  currentPeriodEnd: timestamp("currentPeriodEnd"),
  cancelAtPeriodEnd: tinyint("cancelAtPeriodEnd").notNull().default(0),
  pastDueSince: timestamp("pastDueSince"),
  /** JSON: which reminder mails went out ({trial3, trialEnded, pastDue, locked}). */
  notified: text("notified"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxCustomer: index("idx_wsbilling_customer").on(t.stripeCustomerId),
}));

/** Stripe webhook events already handled (each event id once). Platform table. */
export const billingEvents = mysqlTable("billing_events", {
  eventId: varchar("eventId", { length: 96 }).primaryKey(),
  type: varchar("type", { length: 64 }).notNull(),
  workspaceId: int("workspaceId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  idxCreated: index("idx_billing_events_created").on(t.createdAt),
}));

/**
 * Self-serve sign-up requests waiting for their confirmation link (platform
 * table; nothing is created until the link is opened). The token is stored as
 * a SHA-256 hash and the password as a bcrypt hash. See server/_core/signup.ts.
 */
export const signups = mysqlTable("signups", {
  id: int("id").autoincrement().primaryKey(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  email: varchar("email", { length: 320 }).notNull(),
  name: varchar("name", { length: 128 }).notNull(),
  workspaceName: varchar("workspaceName", { length: 120 }).notNull(),
  passwordHash: varchar("passwordHash", { length: 255 }).notNull(),
  ip: varchar("ip", { length: 64 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  usedAt: timestamp("usedAt"),
}, (t) => ({
  idxEmail: index("idx_signups_email").on(t.email),
}));

/**
 * One free trial per person, ever (migration 0066, Audit 3). `emailKey` = SHA-256
 * of the NORMALISED address (lower case, "+tag" dropped, Gmail dots dropped), so
 * closing a workspace and signing up again, or x+1@ / x+2@, does not start
 * another trial. Kept when the workspace is purged.
 */
export const trialClaims = mysqlTable("trial_claims", {
  emailKey: varchar("emailKey", { length: 64 }).notNull().primaryKey(),
  loginId: int("loginId"),
  workspaceId: int("workspaceId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  idxLogin: index("idx_trial_claims_login").on(t.loginId),
}));

/**
 * A change of sign-in email waiting for its confirmation link (migration 0066,
 * Audit 3): the address changes only when the link sent TO the new address is
 * opened. Token stored as a SHA-256 hash; one hour to live.
 */
export const emailChanges = mysqlTable("email_changes", {
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().primaryKey(),
  userId: int("userId").notNull(),
  newEmail: varchar("newEmail", { length: 320 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  usedAt: timestamp("usedAt"),
}, (t) => ({
  idxUser: index("idx_email_changes_user").on(t.userId),
}));

/**
 * A membership sold on the membership website (meyousocial.com) and the
 * workspace it made (migration 0067, build -300). One row per workspace;
 * (source, externalId) is the website's own key, so a signup sent twice makes
 * one workspace. A workspace with a row here is billed by the website and never
 * by LevelUp (it has no workspace_billing row). `status` other than active
 * suspends it: its members are refused, its owner can read and export, nothing
 * is deleted. See server/_core/websiteMembership.ts.
 */
export const websiteMemberships = mysqlTable("website_memberships", {
  id: int("id").autoincrement().primaryKey(),
  source: varchar("source", { length: 40 }).notNull().default("meyousocial"),
  externalId: varchar("externalId", { length: 120 }).notNull(),
  workspaceId: int("workspaceId").notNull(),
  /** The login (users row with accountId NULL) the membership was made for. */
  loginId: int("loginId").notNull(),
  /** The website's plan slug: member | contributor | steward | founder | trial (any lowercase slug is kept). */
  plan: varchar("plan", { length: 40 }).notNull(),
  /** active | past_due | paused | cancelled | expired */
  status: varchar("status", { length: 16 }).notNull().default("active"),
  /** Most members + open invitations; NULL = no limit. */
  seats: int("seats"),
  /** The address the website has for the member (not the sign-in email; that stays the account's). */
  email: varchar("email", { length: 320 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  /**
   * When the membership ended (cancelled or expired; migration 0075). NULL while it runs, is
   * past_due or paused. NULL on an ended row = the date isn't known yet: such a workspace is
   * never due for deletion (stampMissingEndDates gives it the day it was first noticed).
   */
  endedAt: timestamp("endedAt"),
}, (t) => ({
  uqExt: unique("uq_website_memberships_ext").on(t.source, t.externalId),
  uqWs: unique("uq_website_memberships_ws").on(t.workspaceId),
  idxLogin: index("idx_website_memberships_login").on(t.loginId),
}));

/**
 * One-time sign-in links handed to the membership website (migration 0067).
 * Token stored as a SHA-256 hash; 15 minutes; one use; a newer link cancels the
 * older open ones of the same login. `userId` = the member row it signs in as.
 */
export const signinLinks = mysqlTable("signin_links", {
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().primaryKey(),
  userId: int("userId").notNull(),
  loginId: int("loginId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  usedAt: timestamp("usedAt"),
}, (t) => ({
  idxLogin: index("idx_signin_links_login").on(t.loginId, t.createdAt),
}));

/** Signatures of provisioning calls already used (SHA-256 of the signature; migration 0067). Platform table. */
export const provisionNonces = mysqlTable("provision_nonces", {
  sigHash: varchar("sigHash", { length: 64 }).notNull().primaryKey(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  idxCreated: index("idx_provision_nonces_created").on(t.createdAt),
}));

/**
 * Uploaded files (migration 0064): one row per upload — which workspace owns
 * it, who uploaded it, and where the bytes are. The app hands out
 * /api/files/x/<publicId>/<name>; server/_core/fileProxy.ts serves it only to
 * members of `workspaceId`. `store` is "platform" (LevelUp's storage) or the id
 * of one of the workspace's own stores (workspaces.storage). Because the URL
 * names the row and not the provider, a file can be moved between stores
 * without touching the notes that link to it. Written by workspaceFiles.ts.
 */
export const files = mysqlTable("files", {
  id: int("id").autoincrement().primaryKey(),
  /** Random, unguessable id used in URLs (32 hex). */
  publicId: varchar("publicId", { length: 32 }).notNull().unique(),
  workspaceId: int("workspaceId").notNull(),
  ownerUserId: int("ownerUserId"),
  store: varchar("store", { length: 40 }).notNull().default("platform"),
  /** drive | s3 | forge */
  backend: varchar("backend", { length: 8 }).notNull(),
  /** Drive file id, or the object key. */
  ref: varchar("ref", { length: 1024 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  size: int("size"),
  mime: varchar("mime", { length: 128 }),
  /** 1 = may be opened without signing in through /api/files/p/<publicId> (imported originals shown by outside viewers). */
  isPublic: tinyint("isPublic").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  idxWorkspace: index("idx_files_workspace").on(t.workspaceId),
}));
export type FileRow = typeof files.$inferSelect;

// OAuth tokens table for storing Microsoft Graph and Google Workspace tokens
export const oauthTokens = mysqlTable("oauth_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  provider: varchar("provider", { length: 32 }).notNull(), // an account SLOT: _core/connectedAccounts.ts
  accessToken: secretText("accessToken").notNull(),
  refreshToken: secretText("refreshToken"),
  expiresAt: timestamp("expiresAt").notNull(),
  scope: text("scope"),
  email: varchar("email", { length: 320 }),
  displayName: text("displayName"),
  tenantId: varchar("tenantId", { length: 128 }), // the Microsoft tenant endpoint this account signed in through (-325)
  lastSyncedAt: timestamp("lastSyncedAt"), // Last time calendar/mail was synced from this provider
  autoSyncEnabled: tinyint("autoSyncEnabled").default(1).notNull(), // 1 = enabled, 0 = disabled
  syncFrequency: mysqlEnum("syncFrequency", ["manual", "every5min", "every15min", "every30min", "hourly"]).default("manual").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  // Ensure only one token row per user per provider so upsert works correctly
  uniqueUserProvider: unique('uq_oauth_token_user_provider').on(t.userId, t.provider),
}));

export type OAuthToken = typeof oauthTokens.$inferSelect;
export type InsertOAuthToken = typeof oauthTokens.$inferInsert;

// ─── Help Center ─────────────────────────────────────────────────────────────
export const helpCategories = mysqlTable('help_categories', {
  id: int('id').autoincrement().primaryKey(),
  name: varchar('name', { length: 128 }).notNull(),
  icon: varchar('icon', { length: 32 }).notNull().default('📄'),
  sortOrder: int('sortOrder').notNull().default(0),
});
export type HelpCategory = typeof helpCategories.$inferSelect;

export const helpArticles = mysqlTable('help_articles', {
  id: int('id').autoincrement().primaryKey(),
  slug: varchar('slug', { length: 128 }).notNull().unique(),
  title: varchar('title', { length: 256 }).notNull(),
  summary: text('summary'),
  bodyMarkdown: text('bodyMarkdown'),
  categoryId: int('categoryId'),
  tags: text('tags'),
  status: mysqlEnum('status', ['draft', 'published']).default('draft').notNull(),
  associatedTourId: int('associatedTourId'),
  authorId: int('authorId'),
  viewCount: int('viewCount').notNull().default(0),
  helpfulCount: int('helpfulCount').notNull().default(0),
  notHelpfulCount: int('notHelpfulCount').notNull().default(0),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
});
export type HelpArticle = typeof helpArticles.$inferSelect;

export const helpSearchLog = mysqlTable('help_search_log', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId'),
  query: varchar('query', { length: 512 }).notNull(),
  resultsCount: int('resultsCount').notNull().default(0),
  clickedResultId: int('clickedResultId'),
  satisfied: mysqlEnum('satisfied', ['yes', 'no', 'unknown']).default('unknown'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
});

export const aiHelpConversations = mysqlTable('ai_help_conversations', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  startedAt: timestamp('startedAt').defaultNow().notNull(),
  lastMessageAt: timestamp('lastMessageAt').defaultNow().notNull(),
});

export const aiHelpMessages = mysqlTable('ai_help_messages', {
  id: int('id').autoincrement().primaryKey(),
  conversationId: int('conversationId').notNull(),
  role: mysqlEnum('role', ['user', 'assistant']).notNull(),
  body: text('body').notNull(),
  citedArticleIds: text('citedArticleIds'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
});

// ─── Guided Tours ─────────────────────────────────────────────────────────────
export const tours = mysqlTable('tours', {
  id: int('id').autoincrement().primaryKey(),
  name: varchar('name', { length: 256 }).notNull(),
  description: text('description'),
  type: mysqlEnum('type', ['onboarding', 'feature', 'whats_new', 'custom']).notNull().default('feature'),
  roleTags: text('roleTags'),
  estimatedMinutes: int('estimatedMinutes').notNull().default(3),
  prerequisiteTourId: int('prerequisiteTourId'),
  status: mysqlEnum('status', ['draft', 'published']).default('draft').notNull(),
  createdBy: int('createdBy'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
});
export type Tour = typeof tours.$inferSelect;

export const tourSteps = mysqlTable('tour_steps', {
  id: int('id').autoincrement().primaryKey(),
  tourId: int('tourId').notNull(),
  sortOrder: int('sortOrder').notNull().default(0),
  targetSelector: varchar('targetSelector', { length: 512 }),
  targetDataTourId: varchar('targetDataTourId', { length: 128 }),
  title: varchar('title', { length: 256 }).notNull(),
  bodyMarkdown: text('bodyMarkdown'),
  visualTreatment: mysqlEnum('visualTreatment', ['spotlight', 'pulse', 'arrow', 'coach']).default('spotlight'),
  advanceCondition: mysqlEnum('advanceCondition', ['next_button', 'element_clicked', 'form_field_filled', 'route_changed', 'custom_event']).default('next_button'),
  advanceConfig: text('advanceConfig'),
  skipAllowed: int('skipAllowed').notNull().default(1),
  backAllowed: int('backAllowed').notNull().default(1),
  branchingRules: text('branchingRules'),
});
export type TourStep = typeof tourSteps.$inferSelect;

export const userTourProgress = mysqlTable('user_tour_progress', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  tourId: int('tourId').notNull(),
  status: mysqlEnum('status', ['not_started', 'in_progress', 'completed', 'skipped']).default('not_started').notNull(),
  currentStep: int('currentStep').notNull().default(0),
  startedAt: timestamp('startedAt'),
  completedAt: timestamp('completedAt'),
  lastResumedAt: timestamp('lastResumedAt'),
});

// ─── OneNote Import ──────────────────────────────────────────────────────────
export const onenoteImportJobs = mysqlTable('onenote_import_jobs', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  status: mysqlEnum('status', ['pending', 'running', 'completed', 'failed']).notNull().default('pending'),
  // What was selected to import
  notebookId: varchar('notebookId', { length: 256 }),
  notebookName: varchar('notebookName', { length: 256 }),
  sectionId: varchar('sectionId', { length: 256 }),   // null = all sections
  sectionName: varchar('sectionName', { length: 256 }),
  pageId: varchar('pageId', { length: 256 }),          // null = all pages in section
  // Progress counters
  totalPages: int('totalPages').notNull().default(0),
  importedPages: int('importedPages').notNull().default(0),
  failedPages: int('failedPages').notNull().default(0),
  errorMessage: text('errorMessage'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  completedAt: timestamp('completedAt'),
});
export type OnenoteImportJob = typeof onenoteImportJobs.$inferSelect;
export type InsertOnenoteImportJob = typeof onenoteImportJobs.$inferInsert;

// ─── Password Reset Tokens ──────────────────────────────────────────────────
export const passwordResetTokens = mysqlTable('password_reset_tokens', {
  id: int('id').autoincrement().primaryKey(),
  token: varchar('token', { length: 128 }).notNull().unique(),
  userId: int('userId').notNull(),
  expiresAt: timestamp('expiresAt').notNull(),
  usedAt: timestamp('usedAt'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxUser: index('idx_prt_user').on(t.userId),
}));
export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type InsertPasswordResetToken = typeof passwordResetTokens.$inferInsert;

export const userLearningPreferences = mysqlTable('user_learning_preferences', {
  userId: int('userId').primaryKey(),
  showCoachMascot: int('showCoachMascot').notNull().default(1),
  showProactiveHints: int('showProactiveHints').notNull().default(1),
  completedOnboarding: int('completedOnboarding').notNull().default(0),
  preferredTourSpeed: mysqlEnum('preferredTourSpeed', ['slow', 'normal', 'fast']).default('normal'),
});

// ─── Per-User OAuth App Credentials ─────────────────────────────────────────
// Each user can store their own OAuth app Client ID + Secret so they can
// connect their own Microsoft / Google accounts independently.
export const userOauthCredentials = mysqlTable('user_oauth_credentials', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  provider: varchar('provider', { length: 32 }).notNull(), // 'microsoft' | 'google'
  clientId: varchar('clientId', { length: 512 }).notNull(),
  clientSecret: secretText('clientSecret').notNull(),
  // Admin can mark their credentials as shared so team members can use them (1=shared, 0=private)
  sharedWithTeam: tinyint('sharedWithTeam').default(0).notNull(),
  // Timestamp of last successful credential verification (via validateCredentials)
  lastVerifiedAt: timestamp('lastVerifiedAt').default(sql`null`),
  // Optional Azure AD Tenant ID (Directory ID) — required for single-tenant app registrations.
  // When set, OAuth URLs use the tenant-specific endpoint instead of /common.
  tenantId: varchar('tenantId', { length: 128 }),
  // Comma-separated Microsoft Graph scopes the user has selected (e.g. 'Mail.ReadWrite,Calendars.ReadWrite,Contacts.ReadWrite')
  // NULL means use all default scopes. Only applies to Microsoft provider.
  msScopes: varchar('msScopes', { length: 512 }),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
});
export type UserOauthCredential = typeof userOauthCredentials.$inferSelect;
export type InsertUserOauthCredential = typeof userOauthCredentials.$inferInsert;

// ─── SMTP/IMAP Secondary Email Accounts ────────────────────────────────────
// Store SMTP/IMAP credentials for secondary email accounts (non-OAuth)
export const smtpImapAccounts = mysqlTable('smtp_imap_accounts', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  email: varchar('email', { length: 320 }).notNull(),
  displayName: varchar('displayName', { length: 255 }),
  // IMAP settings
  imapHost: varchar('imapHost', { length: 255 }).notNull(),
  imapPort: int('imapPort').notNull().default(993),
  imapEncryption: mysqlEnum('imapEncryption', ['ssl', 'tls', 'none']).default('ssl').notNull(),
  imapUsername: varchar('imapUsername', { length: 255 }).notNull(),
  imapPassword: secretText('imapPassword').notNull(),
  // SMTP settings
  smtpHost: varchar('smtpHost', { length: 255 }).notNull(),
  smtpPort: int('smtpPort').notNull().default(587),
  smtpEncryption: mysqlEnum('smtpEncryption', ['ssl', 'tls', 'none']).default('tls').notNull(),
  smtpUsername: varchar('smtpUsername', { length: 255 }).notNull(),
  smtpPassword: secretText('smtpPassword').notNull(),
  // Metadata
  lastTestedAt: timestamp('lastTestedAt').default(sql`null`),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  // One SMTP/IMAP account per user — ensures onDuplicateKeyUpdate works as an upsert
  uniqueUserId: unique('uq_smtp_imap_user').on(t.userId),
}));
export type SmtpImapAccount = typeof smtpImapAccounts.$inferSelect;
export type InsertSmtpImapAccount = typeof smtpImapAccounts.$inferInsert;

// ─── System Settings ─────────────────────────────────────────────────────────
// Key-value store for owner-level configuration (e.g. notification sender).
export const systemSettings = mysqlTable('system_settings', {
  key: varchar('key', { length: 128 }).primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
});
export type SystemSetting = typeof systemSettings.$inferSelect;

// ─── Credential Audit Log ────────────────────────────────────────────────────
// Tracks save/clear actions on per-user OAuth app credentials.
export const credentialAuditLog = mysqlTable('credential_audit_log', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),           // whose credential was changed
  provider: varchar('provider', { length: 32 }).notNull(), // 'microsoft' | 'google'
  action: mysqlEnum('action', ['saved', 'cleared']).notNull(),
  performedBy: int('performedBy').notNull(), // userId of who made the change
  performedByName: varchar('performedByName', { length: 256 }),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
});
export type CredentialAuditLog = typeof credentialAuditLog.$inferSelect;
export type InsertCredentialAuditLog = typeof credentialAuditLog.$inferInsert;

// ─── Email Delivery Log ──────────────────────────────────────────────────────
// Records every sendEmail() attempt (success or failure) for auditability.
export const emailDeliveryLog = mysqlTable('email_delivery_log', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId'),                          // sender's userId (null = system)
  workspaceId: int('workspaceId'),                // whose workspace the mail was for (null = platform / pre-0063)
  to: varchar('to', { length: 320 }).notNull(),
  subject: varchar('subject', { length: 512 }).notNull(),
  status: mysqlEnum('status', ['sent', 'failed', 'skipped']).notNull(),
  errorMessage: text('errorMessage'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  // Readers: a user's recent sends (userId, newest first) and the admin log /
  // retention cleanup (createdAt).
  idxUserCreated: index('idx_edl_user_created').on(t.userId, t.createdAt),
  idxCreated: index('idx_edl_created').on(t.createdAt),
}));
export type EmailDeliveryLog = typeof emailDeliveryLog.$inferSelect;
export type InsertEmailDeliveryLog = typeof emailDeliveryLog.$inferInsert;
// ─── Scheduled Task Log ──────────────────────────────────────────────────────
// Records every run of a scheduled task endpoint for observability.
export const scheduledTaskLog = mysqlTable('scheduled_task_log', {
  id: int('id').autoincrement().primaryKey(),
  taskName: varchar('taskName', { length: 128 }).notNull(), // e.g. 'check-expiry'
  ranAt: timestamp('ranAt').defaultNow().notNull(),
  durationMs: int('durationMs'),                // wall-clock time for the run
  emailsSent: int('emailsSent').default(0).notNull(),
  ownerNotified: tinyint('ownerNotified').default(0).notNull(), // 0 = false, 1 = true
  error: text('error'),                         // null on success
});
export type ScheduledTaskLog = typeof scheduledTaskLog.$inferSelect;
export type InsertScheduledTaskLog = typeof scheduledTaskLog.$inferInsert;

// ─── Email Notification Preferences ─────────────────────────────────────────
// Per-user opt-out flags for system-generated emails.
export const emailNotificationPrefs = mysqlTable('email_notification_prefs', {
  userId: int('userId').primaryKey(),
  optOutExpiryEmails: tinyint('optOutExpiryEmails').notNull().default(0), // 0 = subscribed, 1 = opted out
  optOutDigestEmails: tinyint('optOutDigestEmails').notNull().default(0),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
});
export type EmailNotificationPrefs = typeof emailNotificationPrefs.$inferSelect;
export type InsertEmailNotificationPrefs = typeof emailNotificationPrefs.$inferInsert;


// ─── Email Notifications ────────────────────────────────────────────────────
// Track notifications sent to users when new emails arrive
export const emailNotifications = mysqlTable('email_notifications', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  provider: varchar('provider', { length: 32 }).notNull(), // 'microsoft' | 'smtp_imap'
  emailSubject: text('emailSubject').notNull(),
  emailFrom: varchar('emailFrom', { length: 320 }).notNull(),
  emailId: varchar('emailId', { length: 255 }).notNull(),
  read: tinyint('read').default(0).notNull(), // 0 = unread, 1 = read
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  // Prevent duplicate notifications for the same email across repeated syncs
  uniqueUserEmail: unique('uq_email_notif_user_email').on(t.userId, t.emailId),
}));
export type EmailNotification = typeof emailNotifications.$inferSelect;
export type InsertEmailNotification = typeof emailNotifications.$inferInsert;

// ─── Calendar Event Reminders ───────────────────────────────────────────────
// Track reminders for upcoming calendar events
export const eventReminders = mysqlTable('event_reminders', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  provider: varchar('provider', { length: 32 }).notNull(), // 'microsoft' | 'google'
  eventId: varchar('eventId', { length: 255 }).notNull(),
  eventTitle: text('eventTitle').notNull(),
  eventStart: timestamp('eventStart').notNull(),
  reminderType: mysqlEnum('reminderType', ['5min', '15min', '1hour']).notNull(),
  sent: tinyint('sent').default(0).notNull(), // 0 = pending, 1 = sent
  createdAt: timestamp('createdAt').defaultNow().notNull(),
});
export type EventReminder = typeof eventReminders.$inferSelect;
export type InsertEventReminder = typeof eventReminders.$inferInsert;

// ─── Calendar Events ────────────────────────────────────────────────────────
// Persisted calendar events synced from Microsoft/Google
export const calendarEvents = mysqlTable('calendar_events', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  provider: varchar('provider', { length: 32 }).notNull(), // 'microsoft' | 'google'
  eventId: varchar('eventId', { length: 512 }).notNull(),  // provider-native event ID
  title: text('title').notNull(),
  start: timestamp('start').notNull(),
  end: timestamp('end').notNull(),
  location: text('location'),
  description: text('description'),
  organizer: varchar('organizer', { length: 320 }),
  isAllDay: tinyint('isAllDay').default(0).notNull(),
  status: varchar('status', { length: 64 }),  // 'confirmed' | 'tentative' | 'cancelled'
  recurrence: varchar('recurrence', { length: 32 }).default('none'),  // 'none' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly'
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  // Prevent duplicate events for the same provider event across repeated syncs
  uniqueUserProviderEvent: unique('uq_cal_event_user_provider').on(t.userId, t.provider, t.eventId),
  // Index for fast date-range queries
  idxUserStart: index('idx_cal_events_user_start').on(t.userId, t.start),
}));
export type CalendarEvent = typeof calendarEvents.$inferSelect;
export type InsertCalendarEvent = typeof calendarEvents.$inferInsert;

// ─── Secret Expiry Reminders ───────────────────────────────────────────────────────
// Tracks expiry dates for OAuth app secrets so users can be reminded before they lapse.
export const secretExpiryReminders = mysqlTable('secret_expiry_reminders', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  provider: varchar('provider', { length: 32 }).notNull(), // 'microsoft' | 'google'
  label: varchar('label', { length: 128 }).notNull(),      // human-readable name, e.g. "Azure App Secret"
  expiresAt: timestamp('expiresAt').notNull(),             // when the secret expires
  notifyDaysBefore: int('notifyDaysBefore').default(30).notNull(), // how many days before expiry to remind
  lastNotifiedAt: timestamp('lastNotifiedAt'),             // null = not yet notified
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
});
export type SecretExpiryReminder = typeof secretExpiryReminders.$inferSelect;
export type InsertSecretExpiryReminder = typeof secretExpiryReminders.$inferInsert;

// ─── Sync Status ────────────────────────────────────────────────────────────
// Track sync statistics for each provider
export const syncStatus = mysqlTable('sync_status', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  provider: varchar('provider', { length: 32 }).notNull(), // 'microsoft' | 'google' | 'smtp_imap'
  lastSyncAt: timestamp('lastSyncAt'),
  lastSyncStatus: mysqlEnum('lastSyncStatus', ['success', 'failed', 'pending']).default('pending').notNull(),
  syncErrorMessage: text('syncErrorMessage'),
  totalEventsImported: int('totalEventsImported').default(0).notNull(),
  totalEmailsImported: int('totalEmailsImported').default(0).notNull(),
  totalContactsImported: int('totalContactsImported').default(0).notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
});
export type SyncStatus = typeof syncStatus.$inferSelect;
export type InsertSyncStatus = typeof syncStatus.$inferInsert;

// ─── Bookmarks ─────────────────────────────────────────────────────────────
// Web page bookmarks — part of the "Second Brain" knowledge capture system.
export const bookmarks = mysqlTable('bookmarks', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  url: text('url').notNull(),
  title: varchar('title', { length: 512 }),
  description: text('description'),
  favicon: text('favicon'),           // URL to the site's favicon
  ogImage: text('ogImage'),           // Open Graph image URL
  siteName: varchar('siteName', { length: 256 }), // e.g. "GitHub", "Medium"
  tags: text('tags'),                 // JSON array of tag strings, e.g. '["dev","react"]'
  notes: text('notes'),               // user's personal notes about this bookmark
  isRead: tinyint('isRead').default(0).notNull(), // 0 = unread, 1 = read
  isFavorite: tinyint('isFavorite').default(0).notNull(), // 0 = normal, 1 = favorited
  color: varchar('color', { length: 32 }),  // optional color label (matches app color system)
  wordCount: int('wordCount'),              // estimated word count of the page content
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUserCreated: index('idx_bookmarks_user_created').on(t.userId, t.createdAt),
}));
export type Bookmark = typeof bookmarks.$inferSelect;
export type InsertBookmark = typeof bookmarks.$inferInsert;

// Polymorphic links between bookmarks and other entities (ideas, notes)
export const bookmarkLinks = mysqlTable('bookmark_links', {
  id: int('id').autoincrement().primaryKey(),
  bookmarkId: int('bookmarkId').notNull(),
  entityType: varchar('entityType', { length: 32 }).notNull(), // 'idea' | 'note'
  entityId: int('entityId').notNull(),
  userId: int('userId').notNull(),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxBookmark: index('idx_bl_bookmark').on(t.bookmarkId),
  idxEntity: index('idx_bl_entity').on(t.entityType, t.entityId),
  idxUser: index('idx_bl_user').on(t.userId),
}));
export type BookmarkLink = typeof bookmarkLinks.$inferSelect;
export type InsertBookmarkLink = typeof bookmarkLinks.$inferInsert;

// ─── Bookmark Collections (Folders) ────────────────────────────────────────
// Named collections for organising bookmarks (alternative to tags)
export const bookmarkCollections = mysqlTable('bookmark_collections', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  name: varchar('name', { length: 128 }).notNull(),
  description: text('description'),
  color: varchar('color', { length: 32 }).default('#3B82F6'), // hex color
  icon: varchar('icon', { length: 8 }).default('📁'),         // emoji icon
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUser: index('idx_bc_user').on(t.userId),
}));
export type BookmarkCollection = typeof bookmarkCollections.$inferSelect;
export type InsertBookmarkCollection = typeof bookmarkCollections.$inferInsert;

// Junction table: which bookmarks belong to which collection
export const bookmarkCollectionItems = mysqlTable('bookmark_collection_items', {
  id: int('id').autoincrement().primaryKey(),
  collectionId: int('collectionId').notNull(),
  bookmarkId: int('bookmarkId').notNull(),
  userId: int('userId').notNull(),
  addedAt: timestamp('addedAt').defaultNow().notNull(),
}, (t) => ({
  idxCollection: index('idx_bci_collection').on(t.collectionId),
  idxBookmark: index('idx_bci_bookmark').on(t.bookmarkId),
  uniqueItem: unique('uq_bci_col_bm').on(t.collectionId, t.bookmarkId),
}));
export type BookmarkCollectionItem = typeof bookmarkCollectionItems.$inferSelect;
export type InsertBookmarkCollectionItem = typeof bookmarkCollectionItems.$inferInsert;

// ─── Bookmark Shares ────────────────────────────────────────────────────────
// Shareable links for individual bookmarks or whole collections
export const bookmarkShares = mysqlTable('bookmark_shares', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  token: varchar('token', { length: 64 }).notNull().unique(), // random URL-safe token
  title: varchar('title', { length: 256 }),
  description: text('description'),
  // What is being shared: 'collection' | 'selection'
  shareType: mysqlEnum('shareType', ['collection', 'selection']).notNull().default('selection'),
  collectionId: int('collectionId'),    // set when shareType = 'collection'
  bookmarkIds: text('bookmarkIds'),     // JSON array of bookmark IDs when shareType = 'selection'
  expiresAt: timestamp('expiresAt'),    // null = never expires
  viewCount: int('viewCount').notNull().default(0),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxUser: index('idx_bs_user').on(t.userId),
  idxToken: index('idx_bs_token').on(t.token),
}));
export type BookmarkShare = typeof bookmarkShares.$inferSelect;
export type InsertBookmarkShare = typeof bookmarkShares.$inferInsert;

// ─── Team Invites ────────────────────────────────────────────────────────────
// Admin-generated invite tokens that allow new users to register with a password.
export const teamInvites = mysqlTable('team_invites', {
  id: int('id').autoincrement().primaryKey(),
  /** The admin who created the invite */
  invitedBy: int('invitedBy').notNull(),
  /** The workspace the invitee joins (migration 0063; no default — see users.workspaceId). */
  workspaceId: int('workspaceId').notNull(),
  /** 1 = the invitee becomes the workspace's OWNER (operator-created workspaces). */
  asOwner: tinyint('asOwner').default(0).notNull(),
  /** Email address the invite was sent to */
  email: varchar('email', { length: 320 }).notNull(),
  /** Display name hint for the invitee */
  name: varchar('name', { length: 128 }),
  /** Role to assign on acceptance */
  role: mysqlEnum('role', ['user', 'admin']).default('user').notNull(),
  /** Cryptographically random URL-safe token */
  token: varchar('token', { length: 80 }).notNull().unique(),
  /** Whether the invite has been accepted */
  accepted: tinyint('accepted').default(0).notNull(),
  /** When the invite was accepted (null if pending) */
  acceptedAt: timestamp('acceptedAt'),
  /** User ID created on acceptance */
  acceptedUserId: int('acceptedUserId'),
  /** When the invite expires (null = 7 days from creation) */
  expiresAt: timestamp('expiresAt').notNull(),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxInvitedBy: index('idx_ti_invited_by').on(t.invitedBy),
  idxEmail: index('idx_ti_email').on(t.email),
  idxToken: index('idx_ti_token').on(t.token),
}));
export type TeamInvite = typeof teamInvites.$inferSelect;
export type InsertTeamInvite = typeof teamInvites.$inferInsert;

// ─── User Activity Log ───────────────────────────────────────────────────────
// Tracks key engagement actions per user for the Team Activity Feed.
export const userActivityLog = mysqlTable('user_activity_log', {
  id: int('id').autoincrement().primaryKey(),
  /** The user who performed the action */
  userId: int('userId').notNull(),
  /**
   * Action type — one of a fixed set of verbs:
   *   login | task_created | task_completed | note_created | note_updated |
   *   goal_created | habit_completed | bookmark_created | file_uploaded |
   *   calendar_event_created | contact_added | project_created | invite_sent
   */
  action: varchar('action', { length: 64 }).notNull(),
  /** Optional entity type the action applies to (e.g. 'task', 'note') */
  entityType: varchar('entityType', { length: 32 }),
  /** Human-readable title of the entity (e.g. task title, note title) */
  entityTitle: varchar('entityTitle', { length: 255 }),
  /** Optional JSON metadata (e.g. { "taskId": 42, "priority": "high" }) */
  metadata: text('metadata'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxUserId: index('idx_ual_user_id').on(t.userId),
  idxAction: index('idx_ual_action').on(t.action),
  idxCreatedAt: index('idx_ual_created_at').on(t.createdAt),
}));
export type UserActivityLog = typeof userActivityLog.$inferSelect;
export type InsertUserActivityLog = typeof userActivityLog.$inferInsert;

// ─── User App Data ───────────────────────────────────────────────────────────
// Stores each user's full app data as JSON blobs so data survives deployments
// and can be restored across devices/browsers.
export const userAppData = mysqlTable('user_app_data', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull().unique(),
  // tasks / notes / ideas: dropped by migration 0052 (Step 3b, 2026-10-14) —
  // they live only in tasksTable / notesTable / ideasTable.
  projects: mediumtext('projects'),   // JSON array
  goals: mediumtext('goals'),         // JSON array
  journal: mediumtext('journal'),     // JSON array
  habits: mediumtext('habits'),       // JSON array
  contacts: mediumtext('contacts'),   // JSON array
  teams: mediumtext('teams'),         // JSON array
  prefs: mediumtext('prefs'),         // JSON object (mediumtext since migration 0061 — it outgrew text's 64 KB)
  calEvents: mediumtext('calEvents'), // JSON array
  clusters: mediumtext('clusters'),   // JSON array of cluster objects
  programs: mediumtext('programs'),   // JSON array — portfolio layer above projects (migration 0035)
  opportunities: mediumtext('opportunities'), // JSON array — sales pipeline opportunities (migration 0041)
  atlas: mediumtext('atlas'),         // JSON object — Atlas (CFResourcePlanner) snapshot mirror (migration 0043)
  atlasAnnotations: mediumtext('atlasAnnotations'), // JSON object — per-user notes/tags keyed by `{type}:{id}` (migration 0044)
  mindmaps: mediumtext('mindmaps'),   // JSON array of mind-map objects (migration 0046 — made shareable)
  sheets: mediumtext('sheets'),       // JSON array of spreadsheet/Smartsheet-like sheet objects (migration 0047 — shareable)
  decks: mediumtext('decks'),         // JSON array of presentation/slide-deck objects (migration 0048 — shareable)
  finance: mediumtext('finance'),     // JSON object: Money page — accounts/transactions/budgets/bills/goals (migration 0049)
  calGrid: mediumtext('calGrid'),
  // JSON arrays of {id:string,…}: the assistant's chat history and the coach's trash,
  // per-item synced like the other lists (migration 0062; they used to ride in prefs).
  aiChat: mediumtext('aiChat'),
  coachTrash: mediumtext('coachTrash'),     // JSON array: the calendar grid's own events (_calEvents) — server-synced since migration 0053
  // JSON object {tasks?:id[], notes?:id[], ideas?:id[]} — each list's display order (migration 0057).
  // Per-item sync (build -226) no longer delete+re-inserts rows, so PK order stops
  // matching the user's order; load() sorts by this list instead.
  entityOrder: mediumtext('entityOrder'),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUserId: index('idx_uad_user_id').on(t.userId),
}));
export type UserAppData = typeof userAppData.$inferSelect;
export type InsertUserAppData = typeof userAppData.$inferInsert;

/**
 * Relational mirror of the per-user `tasks` JSON blob in user_app_data.
 * Pilot for migrating the blob-based "second brain" data to real tables.
 * The JSON blob stays the source of truth; appData.save dual-writes here so
 * tasks become queryable at the DB level. `raw` keeps the full task object
 * so nothing is lost. IDs are stored as strings — app task ids can be
 * Date.now() values that overflow a 32-bit int.
 */
export const tasksTable = mysqlTable('tasks', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  taskId: varchar('taskId', { length: 40 }).notNull(),
  title: varchar('title', { length: 512 }),
  status: varchar('status', { length: 32 }),
  priority: varchar('priority', { length: 16 }),
  due: varchar('due', { length: 32 }),
  startDate: varchar('startDate', { length: 32 }),
  completedAt: varchar('completedAt', { length: 40 }),
  projectId: varchar('projectId', { length: 40 }),
  clusterId: varchar('clusterId', { length: 40 }),
  myDay: tinyint('myDay').default(0).notNull(),
  context: varchar('context', { length: 64 }),
  assignedTo: varchar('assignedTo', { length: 255 }),
  createdBy: varchar('createdBy', { length: 255 }),
  // Migration 0045 (team-visibility foundation): stable userId-based owner +
  // assignee, alongside the legacy `createdBy`/`assignedTo` name strings (kept
  // for display + back-compat). Access filtering will use these ids. Nullable
  // until backfilled. See the access helper in server/_core/access.ts.
  createdById: int('createdById'),
  assigneeId: int('assigneeId'),
  // Migration 0032: nested subtasks. parentTaskId references another tasks.taskId
  // (string, since taskIds can be Date.now() values). Null = top-level task.
  parentTaskId: varchar('parentTaskId', { length: 40 }),
  // Migration 0032: structured recurrence. JSON-encoded RRULE-shaped object
  // {freq:'daily'|'weekly'|'monthly'|'yearly', interval, byDay?, until?, count?}.
  // Replaces the freeform string `recurring` field inside `raw` going forward.
  recurrenceRule: mediumtext('recurrenceRule'),
  raw: mediumtext('raw'),
  syncedAt: timestamp('syncedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUser: index('idx_tasks_user').on(t.userId),
  idxParent: index('idx_tasks_parent').on(t.userId, t.parentTaskId),
  uqUserTask: unique('uq_tasks_user_task').on(t.userId, t.taskId),
}));
export type TaskRow = typeof tasksTable.$inferSelect;
export type InsertTaskRow = typeof tasksTable.$inferInsert;

/**
 * Relational mirror of the per-user `notes` JSON blob in user_app_data.
 * Step 4 of the relational migration. See `tasksTable` for the pattern.
 * `raw` holds the full note JSON (bodyHtml can be large — mediumtext).
 */
export const notesTable = mysqlTable('notes', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  noteId: varchar('noteId', { length: 40 }).notNull(),
  title: varchar('title', { length: 512 }),
  folderId: varchar('folderId', { length: 40 }),
  pinned: tinyint('pinned').default(0).notNull(),
  starred: tinyint('starred').default(0).notNull(),
  archived: tinyint('archived').default(0).notNull(),
  color: varchar('color', { length: 32 }),
  updatedAt: varchar('updatedAt', { length: 40 }),
  createdAt: varchar('createdAt', { length: 40 }),
  // Migration 0045 (team-visibility foundation): userId-based owner + assignee.
  // Nullable until backfilled. See server/_core/access.ts.
  createdById: int('createdById'),
  assigneeId: int('assigneeId'),
  raw: mediumtext('raw'),
  syncedAt: timestamp('syncedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUser: index('idx_notes_user').on(t.userId),
  uqUserNote: unique('uq_notes_user_note').on(t.userId, t.noteId),
}));
export type NoteRow = typeof notesTable.$inferSelect;
export type InsertNoteRow = typeof notesTable.$inferInsert;

/**
 * Relational mirror of the per-user `ideas` JSON blob in user_app_data.
 * Step 4 of the relational migration. See `tasksTable` for the pattern.
 */
export const ideasTable = mysqlTable('ideas', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  ideaId: varchar('ideaId', { length: 40 }).notNull(),
  title: varchar('title', { length: 512 }),
  stage: varchar('stage', { length: 32 }),
  ideaType: varchar('ideaType', { length: 32 }),
  goalId: varchar('goalId', { length: 40 }),
  iceImpact: int('iceImpact'),
  iceConfidence: int('iceConfidence'),
  iceEase: int('iceEase'),
  createdBy: varchar('createdBy', { length: 255 }),
  createdAt: varchar('createdAt', { length: 40 }),
  raw: mediumtext('raw'),
  syncedAt: timestamp('syncedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUser: index('idx_ideas_user').on(t.userId),
  uqUserIdea: unique('uq_ideas_user_idea').on(t.userId, t.ideaId),
}));
export type IdeaRow = typeof ideasTable.$inferSelect;
export type InsertIdeaRow = typeof ideasTable.$inferInsert;

// ─── External Sources (Smartsheet, Nifty, …) ─────────────────────────────────
// Migration 0032. LevelUp acts as a command center: pulls tasks owned by the
// user from external PM tools and surfaces them alongside native tasks. Source
// tools remain authoritative; we never push back unless the user explicitly
// completes an item (status-only write-back is a v2 add).

/**
 * Per-user API token for an external source (smartsheet | nifty | future).
 * One row per user per source. accountExternalId is the user's identity in
 * that source (e.g., Smartsheet userId, Nifty member id) — captured on token
 * entry so owner-matching can use the canonical id instead of a typed name.
 */
export const externalSourceCredentials = mysqlTable('external_source_credentials', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  source: varchar('source', { length: 32 }).notNull(), // 'smartsheet' | 'nifty'
  // PAT for sources that allow it (Smartsheet). For OAuth sources (Nifty)
  // this holds the access_token after the OAuth dance completes. Nullable
  // since OAuth flows save clientId+clientSecret first, then exchange for
  // an access_token on consent. Migration 0033 dropped the NOT NULL.
  apiToken: secretText('apiToken'),
  accountEmail: varchar('accountEmail', { length: 320 }),
  accountDisplayName: varchar('accountDisplayName', { length: 255 }),
  accountExternalId: varchar('accountExternalId', { length: 128 }),
  // OAuth fields (Nifty). Mirror of oauth_tokens for external sources.
  clientId: varchar('clientId', { length: 255 }),
  clientSecret: secretText('clientSecret'),
  refreshToken: secretText('refreshToken'),
  expiresAt: timestamp('expiresAt'),
  scope: text('scope'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUser: index('idx_ext_cred_user').on(t.userId),
  uqUserSource: unique('uq_ext_cred_user_source').on(t.userId, t.source),
}));
export type ExternalSourceCredential = typeof externalSourceCredentials.$inferSelect;
export type InsertExternalSourceCredential = typeof externalSourceCredentials.$inferInsert;

/**
 * Smartsheet sheets the user wants polled. Per-sheet owner column + match
 * config because column names ("Owner" / "Assignee" / "AO") and owner-value
 * formats ("Idris" / "Idris + Ayesha" / contact-list cells) vary by sheet.
 * matchMode: 'exact' | 'contains' | 'contact' (contact-list cell → match
 * against accountExternalId from credentials).
 */
export const smartsheetWatchedSheets = mysqlTable('smartsheet_watched_sheets', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  sheetId: varchar('sheetId', { length: 64 }).notNull(),
  label: varchar('label', { length: 128 }),
  ownerColumn: varchar('ownerColumn', { length: 64 }).notNull(),
  ownerMatchValue: varchar('ownerMatchValue', { length: 128 }).notNull(),
  matchMode: varchar('matchMode', { length: 16 }).default('contains').notNull(),
  statusColumn: varchar('statusColumn', { length: 64 }),
  dueColumn: varchar('dueColumn', { length: 64 }),
  // Comma-separated list of statuses to exclude (default: "Done,Complete,Closed").
  excludeDoneStatuses: varchar('excludeDoneStatuses', { length: 256 }),
  // Migration 0037: if set, every pulled task auto-links to this LevelUp
  // project (override.localProjectId = defaultProjectId). Lets the sheet
  // function as the source-of-truth task list for a LevelUp project.
  defaultProjectId: varchar('defaultProjectId', { length: 40 }),
  enabled: tinyint('enabled').default(1).notNull(),
  lastPulledAt: timestamp('lastPulledAt'),
  lastError: mediumtext('lastError'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxUser: index('idx_ss_watch_user').on(t.userId),
  uqUserSheet: unique('uq_ss_watch_user_sheet').on(t.userId, t.sheetId),
}));
export type SmartsheetWatchedSheet = typeof smartsheetWatchedSheets.$inferSelect;
export type InsertSmartsheetWatchedSheet = typeof smartsheetWatchedSheets.$inferInsert;

/**
 * NiftyPM projects the user wants polled. Simpler than Smartsheet — Nifty's
 * task model already has typed assignee IDs, so no per-project column config.
 */
export const niftyWatchedProjects = mysqlTable('nifty_watched_projects', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  projectId: varchar('projectId', { length: 64 }).notNull(),
  label: varchar('label', { length: 128 }),
  filterByAssignee: tinyint('filterByAssignee').default(1).notNull(),
  // Migration 0037: mirrors smartsheet_watched_sheets.defaultProjectId.
  defaultProjectId: varchar('defaultProjectId', { length: 40 }),
  // Migration 0042: when 0, the puller drops any Nifty row whose `task`
  // field is set (i.e. it's a subtask of another task). Default 1 keeps
  // current behaviour — subtasks come in and render nested under parents
  // in the Tasks view.
  includeSubtasks: tinyint('includeSubtasks').default(1).notNull(),
  enabled: tinyint('enabled').default(1).notNull(),
  lastPulledAt: timestamp('lastPulledAt'),
  lastError: mediumtext('lastError'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxUser: index('idx_nifty_watch_user').on(t.userId),
  uqUserProject: unique('uq_nifty_watch_user_project').on(t.userId, t.projectId),
}));
export type NiftyWatchedProject = typeof niftyWatchedProjects.$inferSelect;
export type InsertNiftyWatchedProject = typeof niftyWatchedProjects.$inferInsert;

/**
 * Tasks pulled from external sources. Kept in a separate table from the
 * native `tasks` so they render with distinct UI treatment (source badge,
 * non-editable source-owned fields, deep-link back to origin) and so a
 * destructive pull-and-replace can't accidentally wipe native tasks.
 *
 * sourceConfigId points at smartsheetWatchedSheets.id OR niftyWatchedProjects.id
 * (disambiguated by `source`). removedAt is set when a row disappears from
 * the source feed — kept for a grace period so overrides can be tombstoned
 * rather than orphaned.
 */
export const externalTasks = mysqlTable('external_tasks', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  source: varchar('source', { length: 32 }).notNull(),
  sourceConfigId: int('sourceConfigId').notNull(),
  externalId: varchar('externalId', { length: 128 }).notNull(),
  externalUrl: varchar('externalUrl', { length: 1024 }),
  title: varchar('title', { length: 1024 }).notNull(),
  description: mediumtext('description'),
  status: varchar('status', { length: 64 }),
  priority: varchar('priority', { length: 32 }),
  due: varchar('due', { length: 32 }),
  startDate: varchar('startDate', { length: 32 }),
  assignee: varchar('assignee', { length: 255 }),
  projectLabel: varchar('projectLabel', { length: 255 }),
  parentExternalId: varchar('parentExternalId', { length: 128 }),
  raw: mediumtext('raw'),
  fetchedAt: timestamp('fetchedAt').defaultNow().onUpdateNow().notNull(),
  removedAt: timestamp('removedAt'),
  // Migration 0036: stamped the first time the cron sees this row with a
  // done-like status (Done / Complete / Closed / Cancelled / source-specific
  // synonyms). Preserved across subsequent polls; reset to NULL only if the
  // status flips back to open (rare but possible).
  completedAt: timestamp('completedAt'),
}, (t) => ({
  idxUser: index('idx_ext_task_user').on(t.userId),
  idxSourceCfg: index('idx_ext_task_source_cfg').on(t.sourceConfigId),
  idxDue: index('idx_ext_task_due').on(t.userId, t.due),
  idxCompleted: index('idx_ext_task_completed').on(t.userId, t.completedAt),
  uqUserSourceId: unique('uq_ext_task_user_source_id').on(t.userId, t.source, t.externalId),
}));
export type ExternalTask = typeof externalTasks.$inferSelect;
export type InsertExternalTask = typeof externalTasks.$inferInsert;

/**
 * User-local overlay on an external task: My Day flag, local priority override,
 * personal note, local tags, alternate due date. Source data stays clean.
 * When the source row vanishes the override is tombstoned (kept with a
 * "(source removed)" badge) so personal notes are never lost.
 */
export const externalTaskOverrides = mysqlTable('external_task_overrides', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  source: varchar('source', { length: 32 }).notNull(),
  externalId: varchar('externalId', { length: 128 }).notNull(),
  myDay: tinyint('myDay').default(0).notNull(),
  localPriority: varchar('localPriority', { length: 32 }),
  localNote: mediumtext('localNote'),
  localTags: varchar('localTags', { length: 512 }),
  localDue: varchar('localDue', { length: 32 }),
  // Migration 0034: pin an external task to a LevelUp Project so it appears
  // on that project's view alongside native tasks. String to match
  // projects.id (which lives inside the projects JSON blob and uses numeric
  // ids — stored as string here to tolerate both legacy numeric and any
  // future string ids).
  localProjectId: varchar('localProjectId', { length: 40 }),
  // Migration 0038: queued status push. When set, the user has chosen a new
  // status for the source row but hasn't pushed it yet. UI surfaces this as
  // a yellow "pending → X" pill; a topbar "Push N pending" button flushes
  // every queued row via the existing write-back endpoints. Cleared when
  // the next pull observes the source status matching the pending value
  // (or when pushPendingChanges succeeds).
  pendingStatus: varchar('pendingStatus', { length: 128 }),
  pendingStatusAt: timestamp('pendingStatusAt'),
  pendingError: mediumtext('pendingError'),
  tombstoned: tinyint('tombstoned').default(0).notNull(),
  tombstonedAt: timestamp('tombstonedAt'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUser: index('idx_ext_override_user').on(t.userId),
  idxProj: index('idx_ext_override_proj').on(t.userId, t.localProjectId),
  uqUserSourceId: unique('uq_ext_override_user_source_id').on(t.userId, t.source, t.externalId),
}));
export type ExternalTaskOverride = typeof externalTaskOverrides.$inferSelect;
export type InsertExternalTaskOverride = typeof externalTaskOverrides.$inferInsert;

// ─── Time entries (PM polish A3) ──────────────────────────────────────────────
/**
 * Time tracking actuals. taskId may reference either tasksTable.taskId
 * (source='local') or externalTasks.externalId (source='smartsheet'|'nifty').
 * endedAt null = timer currently running. durationMins materialized on stop
 * so reports don't need to compute it on the fly.
 */
export const timeEntries = mysqlTable('time_entries', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  taskId: varchar('taskId', { length: 40 }).notNull(),
  source: varchar('source', { length: 32 }).default('local').notNull(),
  startedAt: timestamp('startedAt').notNull(),
  endedAt: timestamp('endedAt'),
  durationMins: int('durationMins'),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxUserTask: index('idx_time_entries_user_task').on(t.userId, t.taskId),
  idxUserStarted: index('idx_time_entries_user_started').on(t.userId, t.startedAt),
}));
export type TimeEntry = typeof timeEntries.$inferSelect;
export type InsertTimeEntry = typeof timeEntries.$inferInsert;

// ─── Custom Fields (migration 0039) ────────────────────────────────────────
// Per-project field definitions + per-task values. Field types: 'text' |
// 'number' | 'select' | 'date'. For 'select' the options column holds a
// JSON array of allowed values. Values are always stored as text and
// coerced at render time.
export const projectCustomFieldDefs = mysqlTable('project_custom_field_defs', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  projectId: varchar('projectId', { length: 40 }).notNull(),
  name: varchar('name', { length: 128 }).notNull(),
  type: varchar('type', { length: 16 }).default('text').notNull(),
  options: mediumtext('options'),
  sortOrder: int('sortOrder').default(0).notNull(),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxUserProj: index('idx_pcfd_user_proj').on(t.userId, t.projectId),
}));
export type ProjectCustomFieldDef = typeof projectCustomFieldDefs.$inferSelect;

export const taskCustomFieldValues = mysqlTable('task_custom_field_values', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  taskId: varchar('taskId', { length: 40 }).notNull(),
  fieldId: int('fieldId').notNull(),
  value: mediumtext('value'),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  idxUserTask: index('idx_tcfv_user_task').on(t.userId, t.taskId),
  idxField: index('idx_tcfv_field').on(t.fieldId),
  uqTaskField: unique('uq_tcfv_task_field').on(t.userId, t.taskId, t.fieldId),
}));
export type TaskCustomFieldValue = typeof taskCustomFieldValues.$inferSelect;

// ─── Automation rules (migration 0040) ────────────────────────────────────
// Phase-1 rule engine. Trigger values: 'task_status_done' (fires when a task
// flips to Done), 'task_overdue_today' (daily cron, matches tasks past due),
// 'external_task_status' (fires when an external task's status matches a
// configured value). Action values: 'set_my_day', 'add_tag', 'set_priority'.
// triggerConfig / actionConfig hold per-trigger/per-action JSON shape
// (e.g. {tag: 'overdue'} for add_tag; {priority: 'High'} for set_priority).
export const automationRules = mysqlTable('automation_rules', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  trigger: varchar('trigger', { length: 64 }).notNull(),
  triggerConfig: mediumtext('triggerConfig'),
  action: varchar('action', { length: 64 }).notNull(),
  actionConfig: mediumtext('actionConfig'),
  enabled: tinyint('enabled').default(1).notNull(),
  lastFiredAt: timestamp('lastFiredAt'),
  fireCount: int('fireCount').default(0).notNull(),
  lastError: mediumtext('lastError'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  idxUser: index('idx_auto_user').on(t.userId),
}));
export type AutomationRule = typeof automationRules.$inferSelect;

/**
 * AI coach check-ins (build -212, migration 0050). One row per scheduled
 * touchpoint per user per local day — runKey "YYYY-MM-DD:slot" is UNIQUE, so a
 * check-in can never be generated twice. Server-owned state lives HERE, never
 * in user_app_data.prefs (the client saves prefs whole and would clobber it).
 * actions = JSON agent actions the CLIENT applies (applyState none → pending →
 * claimed → applied | skipped), so record shapes and undo stay the app's own.
 */
export const coachMessages = mysqlTable('coach_messages', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  kind: varchar('kind', { length: 32 }).notNull(),
  runKey: varchar('runKey', { length: 64 }).notNull(),
  title: varchar('title', { length: 255 }).notNull(),
  body: mediumtext('body').notNull(),
  pushText: varchar('pushText', { length: 255 }),
  actions: mediumtext('actions'),
  status: varchar('status', { length: 16 }).default('new').notNull(),
  applyState: varchar('applyState', { length: 16 }).default('none').notNull(),
  applyResult: mediumtext('applyResult'),
  channels: varchar('channels', { length: 64 }),
  error: mediumtext('error'),
  emailedAt: timestamp('emailedAt'),
  pushedAt: timestamp('pushedAt'),
  readAt: timestamp('readAt'),
  appliedAt: timestamp('appliedAt'),
  /** JSON (migration 0054): moneyalert {keys[]} — problems already alerted;
   *  reply {parentId, userText, from} — the email the coach answered. */
  meta: mediumtext('meta'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  uqRun: unique('uq_coach_run').on(t.userId, t.runKey),
  idxUserCreated: index('idx_coach_user_created').on(t.userId, t.createdAt),
}));
export type CoachMessage = typeof coachMessages.$inferSelect;

/**
 * Project management module (build -222+, migration 0055).
 *
 * pm_people — people the owner works with who are NOT necessarily LevelUp
 * accounts (delegates, client stakeholders). A person is referred to
 * everywhere by a "person key": "p:<pm_people.id>", "u:<users.id>" (a team
 * member) or "c:<contact id>" (one of the owner's Contacts).
 *
 * pm_records — every other PM item, one row each, edited per record (never a
 * whole-list save, so two devices cannot clobber each other). `kind` is the
 * type (delegation, raci, risk, issue, assumption, decision, stakeholder,
 * commplan, report, milestone, baseline, wbs, alloc, budgetline, cost, change,
 * lesson, template, pmsettings, action, evmsnap, contract, clin, invoice,
 * deliverable); `projectKey` scopes it: "p:<projectId>",
 * "g:<programId>", "atlas:<atlasProjectId>" or "" (global). `refType/refId`
 * point at what it is about (e.g. task / 123). `data` is the JSON body.
 */
export const pmPeople = mysqlTable('pm_people', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  email: varchar('email', { length: 320 }),
  org: varchar('org', { length: 255 }),
  title: varchar('title', { length: 255 }),
  phone: varchar('phone', { length: 64 }),
  linkedUserId: int('linkedUserId'),
  linkedContactId: varchar('linkedContactId', { length: 64 }),
  costRate: int('costRate'),
  capacityHours: int('capacityHours'),
  notes: text('notes'),
  archived: tinyint('archived').default(0).notNull(),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().notNull(),
}, (t) => ({
  idxUser: index('idx_pm_people_user').on(t.userId),
}));
export type PmPerson = typeof pmPeople.$inferSelect;

export const pmRecords = mysqlTable('pm_records', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  projectKey: varchar('projectKey', { length: 128 }).default('').notNull(),
  kind: varchar('kind', { length: 32 }).notNull(),
  refType: varchar('refType', { length: 32 }),
  refId: varchar('refId', { length: 128 }),
  title: varchar('title', { length: 500 }),
  status: varchar('status', { length: 32 }),
  data: mediumtext('data'),
  sortOrder: int('sortOrder').default(0).notNull(),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().notNull(),
  deletedAt: timestamp('deletedAt'),
}, (t) => ({
  idxUserProject: index('idx_pm_rec_user_project').on(t.userId, t.projectKey),
  idxUserKind: index('idx_pm_rec_user_kind').on(t.userId, t.kind),
  // The nudge cron scans every account's live delegations by kind alone.
  idxKindDeleted: index('idx_pm_rec_kind_deleted').on(t.kind, t.deletedAt),
}));
export type PmRecord = typeof pmRecords.$inferSelect;

/** Web-push subscriptions, one per device/browser (build -213, migration 0051). */
export const pushSubscriptions = mysqlTable('push_subscriptions', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId').notNull(),
  endpoint: varchar('endpoint', { length: 512 }).notNull(),
  p256dh: varchar('p256dh', { length: 255 }).notNull(),
  auth: varchar('auth', { length: 255 }).notNull(),
  userAgent: varchar('userAgent', { length: 255 }),
  failCount: int('failCount').default(0).notNull(),
  lastOkAt: timestamp('lastOkAt'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (t) => ({
  uqEndpoint: unique('uq_push_endpoint').on(t.endpoint),
  idxUser: index('idx_push_user').on(t.userId),
}));
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type InsertAutomationRule = typeof automationRules.$inferInsert;

/**
 * Persistent daily usage counters (migration 0056). One row per
 * (userId, bucket, day) — e.g. bucket "email" or "ai". userId 0 holds the
 * workspace-wide total. Read and written only by server/_core/quota.ts.
 */
export const usageCounters = mysqlTable("usage_counters", {
  userId: int("userId").notNull(),
  bucket: varchar("bucket", { length: 32 }).notNull(),
  day: varchar("day", { length: 10 }).notNull(),
  n: int("n").notNull().default(0),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ name: "usage_counters_pk", columns: [t.userId, t.bucket, t.day] }),
}));

/**
 * AI spending (migration 0068, build -305). Daily running totals per
 * (day, workspace, member, provider, model, key source): calls, tokens and the
 * cost in millionths of a US dollar (`estimatedMicros` = the part LevelUp
 * worked out from published prices). Written only by server/_core/aiUsage.ts.
 */
export const aiUsage = mysqlTable("ai_usage", {
  day: varchar("day", { length: 10 }).notNull(),
  workspaceId: int("workspaceId").notNull().default(0),
  userId: int("userId").notNull().default(0),
  provider: varchar("provider", { length: 16 }).notNull(),
  model: varchar("model", { length: 120 }).notNull().default(""),
  keySource: varchar("keySource", { length: 12 }).notNull(),
  calls: int("calls").notNull().default(0),
  inputTokens: bigint("inputTokens", { mode: "number" }).notNull().default(0),
  outputTokens: bigint("outputTokens", { mode: "number" }).notNull().default(0),
  costMicros: bigint("costMicros", { mode: "number" }).notNull().default(0),
  estimatedMicros: bigint("estimatedMicros", { mode: "number" }).notNull().default(0),
  unpricedCalls: int("unpricedCalls").notNull().default(0),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  pk: primaryKey({ name: "ai_usage_pk", columns: [t.day, t.workspaceId, t.userId, t.provider, t.model, t.keySource] }),
  wsDay: index("idx_ai_usage_ws_day").on(t.workspaceId, t.day),
}));

/**
 * Scheduled-email send ledger (migration 0058). One row per email owed and
 * sent: (userId, kind, period), e.g. (7, "digest", "2026-10-25"). Senders
 * claim the row before sending, so two senders (server cron + an open tab, or
 * two deploys overlapping) can never both send. Read/written only by
 * server/_core/sendLedger.ts.
 */
export const sendLedger = mysqlTable("send_ledger", {
  userId: int("userId").notNull(),
  kind: varchar("kind", { length: 64 }).notNull(),
  period: varchar("period", { length: 40 }).notNull(),
  sentAt: timestamp("sentAt").defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ name: "send_ledger_pk", columns: [t.userId, t.kind, t.period] }),
}));

/**
 * Audit log (migration 0059). One row per owner/admin, cross-user or
 * destructive action — who did what to whose data, and when. Written only by
 * server/_core/audit.ts (never throws into the action it records); read by
 * the owner in Settings → Admin → Health & audit.
 */
export const auditLog = mysqlTable("audit_log", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actorUserId"),
  /** The actor's workspace (migration 0063); null = platform-level action or a pre-0063 row. */
  workspaceId: int("workspaceId"),
  actorName: varchar("actorName", { length: 255 }),
  action: varchar("action", { length: 64 }).notNull(),
  targetUserId: int("targetUserId"),
  targetType: varchar("targetType", { length: 32 }),
  targetId: varchar("targetId", { length: 128 }),
  detail: text("detail"),
  ip: varchar("ip", { length: 64 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({
  idxCreated: index("idx_audit_log_created").on(t.createdAt),
}));

/**
 * Error log (migration 0059). Server errors (failed requests, crons — anything
 * logged with console.error) and browser errors reported by signed-in clients,
 * grouped by fingerprint (source + normalised message): a repeat bumps count
 * and lastAt instead of adding a row. Written only by server/_core/errorLog.ts.
 */
export const errorLog = mysqlTable("error_log", {
  id: int("id").autoincrement().primaryKey(),
  fingerprint: varchar("fingerprint", { length: 16 }).notNull().unique(),
  source: varchar("source", { length: 16 }).notNull(),
  message: varchar("message", { length: 1000 }).notNull(),
  stack: text("stack"),
  location: varchar("location", { length: 512 }),
  build: varchar("build", { length: 40 }),
  userId: int("userId"),
  userAgent: varchar("userAgent", { length: 255 }),
  count: int("count").notNull().default(1),
  firstAt: timestamp("firstAt").defaultNow().notNull(),
  lastAt: timestamp("lastAt").defaultNow().notNull(),
}, (t) => ({
  idxLast: index("idx_error_log_last").on(t.lastAt),
}));

/**
 * Note history (migration 0060, build -241). Replaces the copies notes used
 * to carry inside themselves (n.versions, max 20, one per save, only on the
 * device that saved). Written only by server/_core/noteVersions.ts:
 *   • edit     — the note as it was before an edit, at most one every 10
 *                minutes per note (so one per editing session, not per
 *                autosave), recorded by the per-item sync;
 *   • shared   — before a teammate edited a shared note;
 *   • conflict — this device's text when another device's won;
 *   • restore / sync / legacy — before a restore, before a OneNote sync
 *                replaced the text, and copies moved from n.versions;
 *   • deleted  — the whole note (raw) when it is deleted: the Trash.
 */
export const noteVersions = mysqlTable("note_versions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  noteId: varchar("noteId", { length: 40 }).notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  label: varchar("label", { length: 255 }),
  title: varchar("title", { length: 512 }),
  bodyHtml: mediumtext("bodyHtml"),
  body: mediumtext("body"),
  raw: mediumtext("raw"),
  hash: varchar("hash", { length: 16 }).notNull(),
  chars: int("chars").notNull().default(0),
  savedAt: timestamp("savedAt").defaultNow().notNull(),
}, (t) => ({
  idxNote: index("idx_note_versions_note").on(t.userId, t.noteId, t.savedAt),
  idxKind: index("idx_note_versions_kind").on(t.userId, t.kind, t.savedAt),
}));

/**
 * Throttling counters (audit F19) — shared by every instance and kept across
 * deploys (the in-memory limiter reset on each deploy and was per process).
 * Fixed windows: one row per (hashed key, window start); the limiter weighs the
 * previous window in for a sliding estimate. Old rows are pruned as it runs.
 */
export const rateLimits = mysqlTable("rate_limits", {
  bucket: varchar("bucket", { length: 64 }).notNull(),
  windowStart: bigint("windowStart", { mode: "number" }).notNull(),
  hits: int("hits").default(0).notNull(),
}, (t) => ({
  pk: primaryKey({ name: "rate_limits_pk", columns: [t.bucket, t.windowStart] }),
  idxWindow: index("idx_rate_limits_window").on(t.windowStart),
}));

/**
 * Mail copied into LevelUp (migration 0070, build -326; server/_core/mailStore.ts). Each row is one
 * member's own. `box` says where the ORIGINAL is (inbox | sent | archive | trash); `folderId` and
 * `archived` say how the person filed LevelUp's copy, which never changes the mailbox's folders.
 * The sealed columns, mail_bodies and mail_drafts are left out of backups.
 */
export const mailMessages = mysqlTable("mail_messages", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  acct: varchar("acct", { length: 16 }).notNull(),
  extKey: varchar("extKey", { length: 40 }).notNull(),
  extId: varchar("extId", { length: 512 }).notNull(),
  threadKey: varchar("threadKey", { length: 40 }).notNull(),
  src: varchar("src", { length: 40 }),
  box: varchar("box", { length: 8 }).notNull(),
  prevBox: varchar("prevBox", { length: 8 }),
  folderId: int("folderId"),
  archived: tinyint("archived").notNull().default(0),
  at: bigint("at", { mode: "number" }).notNull(),
  isRead: tinyint("isRead").notNull().default(0),
  flagged: tinyint("flagged").notNull().default(0),
  hasAtt: tinyint("hasAtt").notNull().default(0),
  goneAt: bigint("goneAt", { mode: "number" }),
  head: sealedJson("head"),
}, (t) => ({
  uqExt: unique("uq_mail_messages_ext").on(t.userId, t.acct, t.extKey),
  idxView: index("idx_mail_messages_view").on(t.userId, t.box, t.at),
  idxFolder: index("idx_mail_messages_folder").on(t.userId, t.folderId, t.at),
  idxThread: index("idx_mail_messages_thread").on(t.userId, t.threadKey),
}));
export const mailBodies = mysqlTable("mail_bodies", {
  messageId: bigint("messageId", { mode: "number" }).primaryKey(),
  userId: int("userId").notNull(),
  body: sealedJson("body"),
}, (t) => ({ idxUser: index("idx_mail_bodies_user").on(t.userId) }));
export const mailFolders = mysqlTable("mail_folders", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  name: varchar("name", { length: 80 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({ idxUser: index("idx_mail_folders_user").on(t.userId) }));
export const mailSync = mysqlTable("mail_sync", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  acct: varchar("acct", { length: 16 }).notNull(),
  email: varchar("email", { length: 320 }),
  sinceAt: bigint("sinceAt", { mode: "number" }).notNull(),
  state: mediumtext("state"),
  done: tinyint("done").notNull().default(0),
  lastAt: bigint("lastAt", { mode: "number" }),
  error: varchar("error", { length: 500 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => ({ uqAcct: unique("uq_mail_sync_acct").on(t.userId, t.acct) }));
/** status: draft | sending | unsure (the provider never answered: it may have gone out). author: me | claude | claude+me. */
export const mailDrafts = mysqlTable("mail_drafts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  acct: varchar("acct", { length: 16 }).notNull(),
  mode: varchar("mode", { length: 10 }).notNull().default("new"),
  replyTo: bigint("replyTo", { mode: "number" }),
  author: varchar("author", { length: 16 }).notNull().default("me"),
  status: varchar("status", { length: 10 }).notNull().default("draft"),
  error: varchar("error", { length: 300 }),
  content: sealedJson("content"),
  updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
}, (t) => ({ idxUser: index("idx_mail_drafts_user").on(t.userId) }));

/**
 * Meetings (migration 0072, build -347; server/_core/meetingStore.ts). Each row is one member's own
 * and is never read through the workspace: a meeting is private to the person who added it.
 * status: queued | transcribing | analyzing | ready | failed. source: paste | file | audio | hedy (-349).
 * extRef: where an imported meeting came from ("hedy:<sessionId>"), so it is never brought in twice.
 * `head` (title, people, links, what was filed) and meeting_texts are sealed and left out of backups.
 * `audioFile` is the files.publicId of the recording while it exists; it is never sent to the browser.
 */
export const meetings = mysqlTable("meetings", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  status: varchar("status", { length: 16 }).notNull().default("queued"),
  source: varchar("source", { length: 12 }).notNull().default("paste"),
  sessionType: varchar("sessionType", { length: 24 }).notNull().default("general"),
  at: bigint("at", { mode: "number" }).notNull(),
  durationSec: int("durationSec").notNull().default(0),
  minutes: int("minutes").notNull().default(0),
  keepAudio: tinyint("keepAudio").notNull().default(0),
  audioFile: varchar("audioFile", { length: 64 }),
  audioType: varchar("audioType", { length: 80 }),
  tries: int("tries").notNull().default(0),
  error: varchar("error", { length: 300 }),
  head: sealedJson("head"),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
  deletedAt: bigint("deletedAt", { mode: "number" }),
  extRef: varchar("extRef", { length: 80 }),
}, (t) => ({
  idxUser: index("idx_meetings_user").on(t.userId, t.at),
  idxStatus: index("idx_meetings_status").on(t.status),
  uqExt: unique("uq_meetings_ext").on(t.userId, t.extRef),
}));
export const meetingTexts = mysqlTable("meeting_texts", {
  meetingId: int("meetingId").primaryKey(),
  userId: int("userId").notNull(),
  transcript: sealedJson("transcript"),
  result: sealedJson("result"),
  /** what the outside recorder wrote itself (Hedy's recap, minutes, highlights, to-dos), -349 */
  extra: sealedJson("extra"),
}, (t) => ({ idxUser: index("idx_meeting_texts_user").on(t.userId) }));

/**
 * A person's own connection to an outside meeting recorder (build -349: Hedy). One per person per source.
 * The API key and the webhook's signing secret are encrypted and never sent to the browser. hookToken is the
 * random part of the webhook address that tells LevelUp whose connection a delivery is for. Not in the export.
 */
export const meetingSources = mysqlTable("meeting_sources", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  source: varchar("source", { length: 16 }).notNull(),
  region: varchar("region", { length: 4 }).notNull().default("us"),
  apiKey: secretText("apiKey"),
  hookId: varchar("hookId", { length: 80 }),
  hookSecret: secretText("hookSecret"),
  hookToken: varchar("hookToken", { length: 48 }).notNull(),
  accountLabel: varchar("accountLabel", { length: 200 }),
  contextId: varchar("contextId", { length: 80 }),
  contextHash: varchar("contextHash", { length: 40 }),
  settings: text("settings"),
  lastSyncAt: bigint("lastSyncAt", { mode: "number" }),
  lastError: varchar("lastError", { length: 300 }),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
}, (t) => ({
  uqUser: unique("uq_meeting_sources_user").on(t.userId, t.source),
  uqToken: unique("uq_meeting_sources_token").on(t.hookToken),
}));

/**
 * About me (build -349): the profile LevelUp writes and keeps current from the person's own workspace.
 * Private to the person (never the workspace owner), sealed, left out of backups and the export: it is
 * rebuilt from the workspace. sections / edits = { [section]: markdown }; edits are the person's own words
 * and the nightly pass never overwrites them. log = the last changes, newest first, each undoable.
 */
export const aboutMe = mysqlTable("about_me", {
  userId: int("userId").primaryKey(),
  enabled: tinyint("enabled").notNull().default(0),
  sections: sealedJson("sections"),
  edits: sealedJson("edits"),
  log: sealedJson("log"),
  resume: sealedJson("resume"),
  cursor: text("cursor"),
  lastRunAt: bigint("lastRunAt", { mode: "number" }),
  lastFullAt: bigint("lastFullAt", { mode: "number" }),
  error: varchar("error", { length: 300 }),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
});

// ─── Team updates and messages (build -354, migration 0074) ─────────────────
/**
 * A conversation. kind "task": about one task, `ref` = "task:<ownerId>:<taskId>"; who can read it is
 * whoever can see the task, checked live. kind "direct" / "group": the people in chat_members and
 * nobody else, the workspace owner included. See server/_core/chatStore.ts.
 */
export const chatThreads = mysqlTable("chat_threads", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  kind: varchar("kind", { length: 8 }).notNull(),
  ref: varchar("ref", { length: 120 }).notNull(),
  taskOwnerId: int("taskOwnerId"),
  taskId: varchar("taskId", { length: 40 }),
  title: secretText("title"),
  createdBy: int("createdBy").notNull(),
  everyDays: int("everyDays").notNull().default(0),
  dueDay: varchar("dueDay", { length: 10 }),
  askedDay: varchar("askedDay", { length: 10 }),
  lastAt: bigint("lastAt", { mode: "number" }).notNull(),
  changedAt: bigint("changedAt", { mode: "number" }).notNull(),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
}, (t) => ({
  uqRef: unique("uq_chat_threads_ref").on(t.ref),
  idxWs: index("idx_chat_threads_ws").on(t.workspaceId),
  idxEvery: index("idx_chat_threads_every").on(t.everyDays),
}));
export const chatMembers = mysqlTable("chat_members", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  threadId: int("threadId").notNull(),
  userId: int("userId").notNull(),
  lastReadId: int("lastReadId").notNull().default(0),
  emailedId: int("emailedId").notNull().default(0),
  muted: tinyint("muted").notNull().default(0),
  leftAt: bigint("leftAt", { mode: "number" }),
}, (t) => ({
  uq: unique("uq_chat_members").on(t.threadId, t.userId),
  idxUser: index("idx_chat_members_user").on(t.userId),
}));
export const chatMessages = mysqlTable("chat_messages", {
  id: int("id").autoincrement().primaryKey(),
  workspaceId: int("workspaceId").notNull(),
  threadId: int("threadId").notNull(),
  userId: int("userId").notNull(),
  kind: varchar("kind", { length: 10 }).notNull(),
  body: secretText("body"),
  data: text("data"),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  editedAt: bigint("editedAt", { mode: "number" }),
  deletedAt: bigint("deletedAt", { mode: "number" }),
}, (t) => ({
  idxThread: index("idx_chat_messages_thread").on(t.threadId, t.id),
}));
