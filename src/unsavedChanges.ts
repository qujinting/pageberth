import * as React from "react";

/**
 * 当前页面是否还有尚未确认落库的本地修改。
 *
 * 这里只做“离开前提醒”的登记，不保存任何稿件，也不参与协同合并。
 * 各个编辑入口（页面标题、正文、可编辑分享、侧边栏重命名等）在本地修改产生时登记，
 * 在服务端确认保存（或本地编辑被撤销）后注销。
 */
export const UNSAVED_LEAVE_MESSAGE = "当前页面有尚未保存到服务器的修改，离开后这些修改可能丢失。";

const activeSources = new Set<symbol>();
let beforeUnloadInstalled = false;

function onBeforeUnload(event: BeforeUnloadEvent) {
  if (activeSources.size === 0) return;
  // 浏览器不会展示自定义文案，但设置 returnValue + preventDefault 才会弹出原生离开确认。
  event.preventDefault();
  event.returnValue = UNSAVED_LEAVE_MESSAGE;
}

function ensureBeforeUnloadListener() {
  if (beforeUnloadInstalled || typeof window === "undefined") return;
  window.addEventListener("beforeunload", onBeforeUnload);
  beforeUnloadInstalled = true;
}

export function hasUnsavedChanges(): boolean {
  return activeSources.size > 0;
}

/**
 * 有未保存修改时，为浏览器刷新、关闭标签页或跳转到外部地址挂上原生 beforeunload 离开确认。
 * 多个入口同时存在未保存修改时各自持有独立 token，全部保存完成才会解除提示。
 */
export function useUnsavedChangesWarning(unsaved: boolean): void {
  React.useEffect(() => {
    if (!unsaved) return;
    const token = Symbol("unsaved-change");
    activeSources.add(token);
    ensureBeforeUnloadListener();
    return () => {
      activeSources.delete(token);
    };
  }, [unsaved]);
}
