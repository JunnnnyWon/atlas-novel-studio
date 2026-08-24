import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AtlasProjectRole } from "./atlas-auth";

export type ProjectMembership = {
  userId: string;
  email?: string;
  tenantId: string;
  workspaceId: string;
  role: AtlasProjectRole;
};

export type MembershipStoreKind = "file" | "postgres";

export type MembershipIdentity = {
  userId: string;
  email?: string;
};

export type MembershipWorkspaceScope = {
  tenantId: string;
  workspaceId: string;
};

export type MembershipStore = {
  kind: MembershipStoreKind;
  listWorkspaceMemberships(scope: MembershipWorkspaceScope): Promise<ProjectMembership[]>;
  findMembershipsForIdentity(identity: MembershipIdentity): Promise<ProjectMembership[]>;
  upsertMembership(membership: ProjectMembership): Promise<ProjectMembership>;
  deleteMembership(input: MembershipWorkspaceScope & { userId: string }): Promise<void>;
};

export type MembershipQueryResult = {
  rows: Array<Record<string, unknown>>;
};

export type MembershipQuery = (
  text: string,
  values?: unknown[]
) => Promise<MembershipQueryResult>;

export type FileMembershipStoreOptions = {
  path?: string;
};

export type PostgresMembershipStoreOptions = {
  databaseUrl?: string;
  query?: MembershipQuery;
};

type MembershipEnv = Record<string, string | undefined>;

let membershipStoreOverride: MembershipStore | undefined;
let cachedPool:
  | {
      databaseUrl: string;
      query: MembershipQuery;
    }
  | undefined;

function currentEnv(): MembershipEnv {
  return typeof process === "undefined" ? {} : process.env;
}

function defaultMembershipPath() {
  return join(process.cwd(), "data", "memberships.json");
}

function validRole(value: unknown): AtlasProjectRole {
  return value === "viewer" || value === "writer" || value === "owner" ? value : "viewer";
}

function sanitizeMembership(input: ProjectMembership): ProjectMembership {
  const userId = input.userId.trim();
  const tenantId = input.tenantId.trim();
  const workspaceId = input.workspaceId.trim();

  if (!userId || !tenantId || !workspaceId) {
    throw new Error("membership requires userId, tenantId, and workspaceId");
  }

  return {
    userId,
    email: input.email?.trim().toLowerCase() || undefined,
    tenantId,
    workspaceId,
    role: validRole(input.role)
  };
}

function sortMemberships(memberships: ProjectMembership[]) {
  return memberships.toSorted((left, right) => (
    left.userId.localeCompare(right.userId) ||
    left.tenantId.localeCompare(right.tenantId) ||
    left.workspaceId.localeCompare(right.workspaceId)
  ));
}

function membershipKey(membership: MembershipWorkspaceScope & { userId: string }) {
  return `${membership.tenantId}:${membership.workspaceId}:${membership.userId}`;
}

function rowMembership(row: Record<string, unknown>): ProjectMembership {
  return sanitizeMembership({
    tenantId: String(row.tenant_id ?? row.tenantId ?? ""),
    workspaceId: String(row.workspace_id ?? row.workspaceId ?? ""),
    userId: String(row.user_id ?? row.userId ?? ""),
    email: typeof (row.email ?? row.emailAddress) === "string" ? String(row.email ?? row.emailAddress) : undefined,
    role: validRole(row.role)
  });
}

async function readMembershipFile(path: string): Promise<ProjectMembership[]> {
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as { memberships?: ProjectMembership[] };
    return Array.isArray(parsed.memberships)
      ? parsed.memberships.map(sanitizeMembership)
      : [];
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

async function writeMembershipFile(path: string, memberships: ProjectMembership[]) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ memberships: sortMemberships(memberships) }, null, 2), "utf8");
}

export function createFileMembershipStore(options: FileMembershipStoreOptions = {}): MembershipStore {
  const path = options.path ?? defaultMembershipPath();

  return {
    kind: "file",
    async listWorkspaceMemberships(scope) {
      const memberships = await readMembershipFile(path);
      return sortMemberships(memberships.filter((membership) => (
        membership.tenantId === scope.tenantId && membership.workspaceId === scope.workspaceId
      )));
    },
    async findMembershipsForIdentity(identity) {
      const normalizedEmail = identity.email?.trim().toLowerCase();
      const memberships = await readMembershipFile(path);
      return sortMemberships(memberships.filter((membership) => (
        membership.userId === identity.userId ||
        (normalizedEmail && membership.email === normalizedEmail)
      )));
    },
    async upsertMembership(input) {
      const membership = sanitizeMembership(input);
      const memberships = await readMembershipFile(path);
      const next = memberships.filter((candidate) => membershipKey(candidate) !== membershipKey(membership));
      next.push(membership);
      await writeMembershipFile(path, next);
      return membership;
    },
    async deleteMembership(input) {
      const memberships = await readMembershipFile(path);
      await writeMembershipFile(
        path,
        memberships.filter((membership) => membershipKey(membership) !== membershipKey(input))
      );
    }
  };
}

function createDefaultPostgresQuery(databaseUrl: string): MembershipQuery {
  if (cachedPool?.databaseUrl === databaseUrl) {
    return cachedPool.query;
  }

  const query: MembershipQuery = async (text, values = []) => {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: databaseUrl });
    cachedPool = {
      databaseUrl,
      query: (queryText, queryValues = []) =>
        pool.query(queryText, queryValues) as Promise<MembershipQueryResult>
    };
    return cachedPool.query(text, values);
  };

  cachedPool = {
    databaseUrl,
    query
  };
  return query;
}

export function createPostgresMembershipStore(
  options: PostgresMembershipStoreOptions = {}
): MembershipStore {
  const databaseUrl = options.databaseUrl ?? currentEnv().DATABASE_URL;
  const query = options.query ?? createDefaultPostgresQuery(databaseUrl ?? "");

  return {
    kind: "postgres",
    async listWorkspaceMemberships(scope) {
      const result = await query(
        `SELECT tenant_id, workspace_id, user_id, email, role
         FROM atlas_project_memberships
         WHERE tenant_id = $1 AND workspace_id = $2
         ORDER BY user_id ASC`,
        [scope.tenantId, scope.workspaceId]
      );

      return result.rows.map(rowMembership);
    },
    async findMembershipsForIdentity(identity) {
      const result = await query(
        `SELECT tenant_id, workspace_id, user_id, email, role
         FROM atlas_project_memberships
         WHERE user_id = $1 OR ($2::text IS NOT NULL AND email = $2)
         ORDER BY tenant_id ASC, workspace_id ASC`,
        [identity.userId, identity.email?.trim().toLowerCase() || null]
      );

      return result.rows.map(rowMembership);
    },
    async upsertMembership(input) {
      const membership = sanitizeMembership(input);
      const result = await query(
        `INSERT INTO atlas_project_memberships (
           tenant_id, workspace_id, user_id, email, role, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (tenant_id, workspace_id, user_id)
         DO UPDATE SET email = EXCLUDED.email, role = EXCLUDED.role, updated_at = NOW()
         RETURNING tenant_id, workspace_id, user_id, email, role`,
        [
          membership.tenantId,
          membership.workspaceId,
          membership.userId,
          membership.email ?? null,
          membership.role
        ]
      );

      return result.rows[0] ? rowMembership(result.rows[0]) : membership;
    },
    async deleteMembership(input) {
      await query(
        `DELETE FROM atlas_project_memberships
         WHERE tenant_id = $1 AND workspace_id = $2 AND user_id = $3`,
        [input.tenantId, input.workspaceId, input.userId]
      );
    }
  };
}

export function resolveMembershipStore(input?: { env?: MembershipEnv }): MembershipStore {
  if (membershipStoreOverride) {
    return membershipStoreOverride;
  }

  const env = input?.env ?? currentEnv();
  return env.DATABASE_URL?.trim()
    ? createPostgresMembershipStore({ databaseUrl: env.DATABASE_URL })
    : createFileMembershipStore({ path: env.ATLAS_MEMBERSHIP_PATH });
}

export function setMembershipStoreForTests(store: MembershipStore | undefined) {
  membershipStoreOverride = store;
}
