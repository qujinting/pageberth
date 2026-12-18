import * as React from "react";

export interface EditorUiState {
  theme: "light" | "dark";
  canEdit: boolean;
  voterKey: string;
}

export const EditorUiContext = React.createContext<EditorUiState>({
  theme: "light",
  canEdit: true,
  voterKey: "local",
});

export function useEditorUi(): EditorUiState {
  return React.useContext(EditorUiContext);
}
