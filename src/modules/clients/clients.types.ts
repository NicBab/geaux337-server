export type ClientAccount = {
  id: string;
  username: string | null;
  name: string | null;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
  connectedAccounts: string[];
  status: "active" | "banned" | "locked" | "deprovisioned";
  joined: string;
  lastActive: string | null;
};
export type ClientDirectoryPage = {
  clients: ClientAccount[];
  total: number;
  page: number;
  pageSize: number;
};
