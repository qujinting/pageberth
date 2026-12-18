import * as React from "react";
import type { PageMeta, User } from "./types";
import type { CreatePageOptions } from "./templates";

export interface WorkspaceCtx {
  user: User;
  pages: PageMeta[];
  pagesLoading: boolean;
  canEdit: boolean;
  refreshPages: () => Promise<void>;
  patchPage: (id: string, patch: Partial<PageMeta>) => void;
  createPage: (parentId?: string | null, options?: CreatePageOptions) => Promise<void>;
  openTemplatePicker: (parentId?: string | null) => void;
  movePage: (id: string, parentId: string | null, index?: number) => Promise<boolean>;
  renamePage: (id: string, title: string) => Promise<boolean>;
  deletePage: (id: string) => Promise<void>;
  reorderPages: (ids: string[]) => Promise<void>;
  openMemberModal: () => void;
  openTrashModal: () => void;
  openCommandPalette: () => void;
  sidebarOpen: boolean;
  openSidebar: () => void;
  closeSidebar: () => void;
  themeDark: boolean;
  setThemeDark: (v: boolean) => void;
}

export const WorkspaceContext = React.createContext<WorkspaceCtx | null>(null);

export function useWorkspace(): WorkspaceCtx {
  const ctx = React.useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside Workspace");
  return ctx;
}
