import * as React from "react";
import type { Role, ShareRole } from "../types";

export interface EditorUiState {
  theme: "light" | "dark";
  canEdit: boolean;
  voterKey: string;
  /** member = signed-in workspace member; share = anonymous public share visitor */
  mode: "member" | "share";
  role: Role | ShareRole;
}

export const EditorUiContext = React.createContext<EditorUiState>({
  theme: "light",
  canEdit: true,
  voterKey: "local",
  mode: "member",
  role: "member",
});

export function useEditorUi(): EditorUiState {
  return React.useContext(EditorUiContext);
}
