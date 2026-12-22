import {
  pgTable,
  serial,
  text,
  doublePrecision,
  integer,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Anonymous crowdsourced transit check-ins table for cities without open GPS feeds.
 *
 * Strict privacy-by-schema design:
 * - Zero PII columns (no user_id, ip_address, session_id, device_id, or hash).
 * - Zero free-text columns (only predefined city, route, status, crowd_level, direction codes).
 * - Coordinates are fuzzed/snapped to a ~50-100m grid (3 decimal places) before insert.
 * - Every row carries an explicit `expires_at` timestamp (50-minute TTL) and is lazily
 *   purged from PostgreSQL once expired so permanent location histories never accumulate.
 */
export const checkinsTable = pgTable(
  "checkins",
  {
    id: serial("id").primaryKey(),
    city: text("city").notNull().default("coimbatore"),
    route: text("route").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    status: text("status").notNull(),
    crowdLevel: text("crowd_level").notNull(),
    direction: text("direction").notNull(),
    outdatedVotes: integer("outdated_votes").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("checkins_expires_at_idx").on(table.expiresAt),
    index("checkins_city_route_idx").on(table.city, table.route),
  ],
);

/**
 * Anonymous city-level pioneer pledge counts for cities that do not yet have
 * open real-time GTFS-RT bus feeds. Stores only aggregate counts—zero PII.
 */
export const cityPledgesTable = pgTable("city_pledges", {
  cityId: text("city_id").primaryKey(),
  pledgeCount: integer("pledge_count").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertCheckinSchema = createInsertSchema(checkinsTable).omit({
  id: true,
  outdatedVotes: true,
  createdAt: true,
});

export type InsertCheckin = z.infer<typeof insertCheckinSchema>;
export type CheckinRow = typeof checkinsTable.$inferSelect;
export type CityPledgeRow = typeof cityPledgesTable.$inferSelect;
