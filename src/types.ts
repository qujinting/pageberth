export type Role = "owner" | "editor" | "viewer";
export type ShareRole = "view" | "edit";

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
  /** 文档管理员（创建者）的用户 id；不等同于工作区系统管理员。 */
  createdBy: string | null;
  /** 公开有效期截止时间（毫秒时间戳）；null 表示长期有效。到期后仅文档管理员可查看。 */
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
  edit: ShareLink | null;
}

export interface PresenceUser {
  clientId: number;
  id?: string;
  name: string;
  color: string;
  /** Browser · OS label for share guests (optional; members have no device label). */
  device?: string;
  isSelf?: boolean;
}
