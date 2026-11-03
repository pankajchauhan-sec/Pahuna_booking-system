/** Drizzle table definitions. The SQL migrations are the source of truth (RLS, triggers, checks); these mirror them for typed queries. */
import { bigint, customType, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const property = pgTable('property', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  legalName: text('legal_name').notNull(),
  address: text('address').notNull(),
  city: text('city').notNull(),
  gstin: text('gstin'),
  regime: text('regime', { enum: ['regular', 'composition', 'unregistered'] }).notNull(),
  stateCode: text('state_code').notNull(),
  invoicePrefix: text('invoice_prefix').notNull(),
  plan: text('plan', { enum: ['rooms', 'rest', 'both'] }).notNull(),
  status: text('status', { enum: ['trial', 'active', 'suspended'] }).notNull(),
  trialEndsAt: ts('trial_ends_at'),
  validUntil: ts('valid_until'),
  mode: text('mode', { enum: ['cloud', 'local'] }).notNull(),
  logoUrl: text('logo_url'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const appUser = pgTable('app_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  propertyId: uuid('property_id').notNull(),
  name: text('name').notNull(),
  mobile: text('mobile'),
  email: text('email'),
  role: text('role', { enum: ['owner', 'manager', 'frontdesk', 'captain', 'kitchen', 'hksup', 'housekeeper'] }).notNull(),
  status: text('status', { enum: ['invited', 'active', 'removed'] }).notNull(),
  passwordHash: text('password_hash'),
  pinHash: text('pin_hash'),
  failedLogins: integer('failed_logins').notNull(),
  lockedUntil: ts('locked_until'),
  removedAt: ts('removed_at'),
  removedBy: uuid('removed_by'),
  removedReason: text('removed_reason', { enum: ['left', 'role_change', 'other'] }),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const session = pgTable('session', {
  id: uuid('id').primaryKey().defaultRandom(),
  propertyId: uuid('property_id').notNull(),
  userId: uuid('user_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  userAgent: text('user_agent'),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
});

export const auditEvent = pgTable('audit_event', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  propertyId: uuid('property_id').notNull(),
  at: ts('at').notNull(),
  actorId: uuid('actor_id'),
  actorLabel: text('actor_label').notNull(),
  action: text('action').notNull(),
  entity: text('entity'),
  entityId: text('entity_id'),
  data: jsonb('data').notNull(),
});

export const outboxEvent = pgTable('outbox_event', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  propertyId: uuid('property_id').notNull(),
  topic: text('topic').notNull(),
  payload: jsonb('payload').notNull(),
  deliverAt: ts('deliver_at').notNull(),
  createdAt: ts('created_at').notNull(),
  publishedAt: ts('published_at'),
});

export const schema = { property, appUser, session, auditEvent, outboxEvent };
export type AppUser = typeof appUser.$inferSelect;
export type Property = typeof property.$inferSelect;
