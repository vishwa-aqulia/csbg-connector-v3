import { sql } from "drizzle-orm";
import { pgTable, text, varchar, integer, boolean, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

export const commusoftUsers = pgTable("commusoft_users", {
  id: integer("id").primaryKey(),
  name: text("name"),
  surname: text("surname"),
  email: text("email"),
  addressLine1: text("address_line1"),
  addressLine2: text("address_line2"),
  addressLine3: text("address_line3"),
  town: text("town"),
  county: text("county"),
  postcode: text("postcode"),
  mobile: text("mobile"),
  telephone: text("telephone"),
  userType: text("user_type"),
  status: text("status"),
  engineerShiftId: integer("engineer_shift_id"),
  appearOnDiary: boolean("appear_on_diary").default(false),
  suspended: boolean("suspended").default(false),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftEngineerShifts = pgTable("commusoft_engineer_shifts", {
  id: integer("id").primaryKey(),
  shiftName: text("shift_name"),
  description: text("description"),
  userIds: text("user_ids").array(),
  status: text("status"),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftShiftSchedules = pgTable("commusoft_shift_schedules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  csvId: integer("csv_id"),
  shiftId: integer("shift_id"),
  day: integer("day"),
  startTime: text("start_time"),
  endTime: text("end_time"),
  shiftType: text("shift_type"),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftSkills = pgTable("commusoft_skills", {
  id: integer("id").primaryKey(),
  description: text("description"),
  order: integer("order"),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftMappingSkills = pgTable("commusoft_mapping_skills", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  csvId: integer("csv_id"),
  userId: integer("user_id"),
  skillId: integer("skill_id"),
  tableType: integer("table_type"),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftDiaries = pgTable("commusoft_diaries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  csvId: integer("csv_id"),
  type: integer("type"),
  tablePkId: integer("table_pk_id"),
  typeOfEvent: integer("type_of_event"),
  fromDateTime: text("from_date_time"),
  toDateTime: text("to_date_time"),
  engineerId: integer("engineer_id"),
  description: text("description"),
  engineerNotes: text("engineer_notes"),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftJobs = pgTable("commusoft_jobs", {
  id: integer("id").primaryKey(),
  description: text("description"),
  quotedAmount: text("quoted_amount"),
  status: text("status"),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftJobParts = pgTable("commusoft_job_parts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  csvId: integer("csv_id"),
  jobId: integer("job_id"),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftProperties = pgTable("commusoft_properties", {
  id: integer("id").primaryKey(),
  firstName: text("first_name"),
  surname: text("surname"),
  addressLine1: text("address_line1"),
  postcode: text("postcode"),
  customerId: integer("customer_id"),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const commusoftContacts = pgTable("commusoft_contacts", {
  id: integer("id").primaryKey(),
  name: text("name"),
  surname: text("surname"),
  companyName: text("company_name"),
  mainContact: boolean("main_contact").default(false),
  deleted: boolean("deleted").default(false),
  rawData: jsonb("raw_data"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const knownPostcodes = pgTable("known_postcodes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  addressKey: text("address_key").notNull().unique(),
  postcode: text("postcode").notNull(),
  addressLine1: text("address_line1"),
  town: text("town"),
  county: text("county"),
  source: text("source").default("manual"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type KnownPostcode = typeof knownPostcodes.$inferSelect;

export const dataAlerts = pgTable("data_alerts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  alertType: text("alert_type").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: integer("entity_id"),
  entityName: text("entity_name"),
  message: text("message").notNull(),
  details: jsonb("details"),
  status: text("status").default("pending"),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type DataAlert = typeof dataAlerts.$inferSelect;
export type InsertDataAlert = typeof dataAlerts.$inferInsert;

export type CommusoftUser = typeof commusoftUsers.$inferSelect;
export type CommusoftEngineerShift = typeof commusoftEngineerShifts.$inferSelect;
export type CommusoftShiftSchedule = typeof commusoftShiftSchedules.$inferSelect;
export type CommusoftSkill = typeof commusoftSkills.$inferSelect;
export type CommusoftMappingSkill = typeof commusoftMappingSkills.$inferSelect;
export type CommusoftJobPart = typeof commusoftJobParts.$inferSelect;
export type CommusoftProperty = typeof commusoftProperties.$inferSelect;
export type CommusoftContact = typeof commusoftContacts.$inferSelect;
export type CommusoftDiary = typeof commusoftDiaries.$inferSelect;
export type CommusoftJob = typeof commusoftJobs.$inferSelect;

export const conversations = pgTable("conversations", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  title: text("title").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const messages = pgTable("messages", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  conversationId: integer("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertConversationSchema = createInsertSchema(conversations).omit({
  id: true,
  createdAt: true,
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  createdAt: true,
});

export type Conversation = typeof conversations.$inferSelect;
export type InsertConversation = z.infer<typeof insertConversationSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
