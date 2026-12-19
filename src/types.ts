export type Role = "admin" | "member";
export type ShareRole = "view";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: number;
}

export interface PageMeta {
  id: string;
  title: string;
  parentId: string | null;
  position: number;
  createdAt: number;
  updatedAt: number;
  /** 文档所有者：只有该用户可以查看和编辑此私有页面。 */
  ownerId: string;
  /** 公开只读链接的有效期截止时间（毫秒时间戳）；null 表示长期有效。 */
  publicExpiresAt: number | null;
}

export interface ShareLink {
  id: string;
  role: ShareRole;
  url: string;
  createdAt: number;
}

export interface SharesState {
  view: ShareLink | null;
}

export interface PresenceUser {
  clientId: number;
  id?: string;
  name: string;
  color: string;
  /** Browser · OS label for share guests (optional; registered users have no device label). */
  device?: string;
  isSelf?: boolean;
}
