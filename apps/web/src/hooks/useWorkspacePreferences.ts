import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_MEMO_LIST_WIDTH_PX,
  DEFAULT_NOTEBOOK_SIDEBAR_WIDTH_PX,
  IMAGE_COMPRESSION_STORAGE_KEY,
  clampMemoListWidth,
  clampNotebookSidebarWidth,
  readDesktopFocusModePreference,
  readDesktopFocusWidthPreference,
  readImageCompressionPreference,
  readMemoListWidthPreference,
  readNotebookSidebarCollapsedPreference,
  readNotebookSidebarWidthPreference,
  readShortcutSettingsPreference,
  readStoredImageCompressionPreference,
  writeDesktopFocusModePreference,
  writeDesktopFocusWidthPreference,
  writeImageCompressionPreference,
  writeMemoListWidthPreference,
  writeNotebookSidebarCollapsedPreference,
  writeNotebookSidebarWidthPreference,
  writeShortcutSettingsPreference,
  type DesktopFocusWidth,
  type ShortcutSettings,
} from "@/lib/app-helpers";
import { api } from "@/lib/api";
import { defaultSidebar, sidebarStorageKey, type SidebarPreference } from "@/lib/sidebar-preference";

export const useWorkspacePreferences = (scope: string, options?: { demoMode?: boolean }) => {
  const demoMode = options?.demoMode ?? false;
  const key = sidebarStorageKey(scope);
  const [sidebar, setSidebar] = useState<SidebarPreference>(() => {
    try {
      const stored = localStorage.getItem(key);
      if (!stored) return defaultSidebar;
      const value = JSON.parse(stored);
      if ([value?.navigation, value?.shortcuts, value?.hidden].every(Array.isArray)) return value;
      console.warn("Invalid sidebar preferences");
    } catch (error) {
      console.warn("Could not read sidebar preferences", error);
    }
    // As with other workspace preferences, restricted storage must not block startup.
    return defaultSidebar;
  });
  const updateSidebar = (next: SidebarPreference) => {
    try {
      if (next === defaultSidebar) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
    } catch (error) {
      // Keep the current workspace usable when browser storage is restricted.
      console.warn("Could not save sidebar preferences", error);
    }
    setSidebar(next);
  };

  const [imageCompressionEnabled, setImageCompressionEnabledState] = useState(readImageCompressionPreference);
  // Captured before any effect writes the default cache, so first-run migration
  // only uploads a choice the user actually made in this browser.
  const [initialStoredImageCompression] = useState(readStoredImageCompressionPreference);
  const imageCompressionRevision = useRef(0);
  const [desktopFocusMode, setDesktopFocusModeState] = useState(readDesktopFocusModePreference);
  const [desktopFocusWidth, setDesktopFocusWidthState] = useState(readDesktopFocusWidthPreference);
  const [notebookSidebarCollapsed, setNotebookSidebarCollapsedState] = useState(readNotebookSidebarCollapsedPreference);
  const [notebookSidebarWidth, setNotebookSidebarWidthState] = useState(readNotebookSidebarWidthPreference);
  const [shortcutSettings, setShortcutSettings] = useState<ShortcutSettings>(readShortcutSettingsPreference);
  const [memoListWidth, setMemoListWidthState] = useState(readMemoListWidthPreference);

  useEffect(() => writeShortcutSettingsPreference(shortcutSettings), [shortcutSettings]);

  // The account value survives redeploys and follows the user across browsers;
  // localStorage remains the immediate cache for note windows and offline use.
  useEffect(() => {
    const request = ++imageCompressionRevision.current;
    if (demoMode) return;
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await api.getImageCompressionPreference();
        if (cancelled || request !== imageCompressionRevision.current) return;
        if (loaded.imageCompressionEnabled === null) {
          if (initialStoredImageCompression === null) return;
          writeImageCompressionPreference(initialStoredImageCompression);
          setImageCompressionEnabledState(initialStoredImageCompression);
          const saved = await api.updateImageCompressionPreference(initialStoredImageCompression);
          if (cancelled || request !== imageCompressionRevision.current) return;
          if (typeof saved.imageCompressionEnabled === "boolean") {
            writeImageCompressionPreference(saved.imageCompressionEnabled);
            setImageCompressionEnabledState(saved.imageCompressionEnabled);
          }
          return;
        }
        writeImageCompressionPreference(loaded.imageCompressionEnabled);
        setImageCompressionEnabledState(loaded.imageCompressionEnabled);
      } catch {
        // Offline, token-only sessions and older servers keep the localStorage preference.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [demoMode, initialStoredImageCompression]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== IMAGE_COMPRESSION_STORAGE_KEY) return;
      imageCompressionRevision.current += 1;
      setImageCompressionEnabledState(readImageCompressionPreference());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setImageCompressionEnabled = useCallback((enabled: boolean) => {
    const request = ++imageCompressionRevision.current;
    writeImageCompressionPreference(enabled);
    setImageCompressionEnabledState(enabled);
    if (demoMode) return;
    void api.updateImageCompressionPreference(enabled).then((saved) => {
      if (request !== imageCompressionRevision.current || typeof saved.imageCompressionEnabled !== "boolean") return;
      writeImageCompressionPreference(saved.imageCompressionEnabled);
      setImageCompressionEnabledState(saved.imageCompressionEnabled);
    }).catch(() => {
      // Keep the optimistic choice for now; the next successful load or toggle syncs it again.
    });
  }, [demoMode]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    void window.edgeeverDesktop?.setMenuBar?.({ toggleShortcut: shortcutSettings.toggleMenuBar }).catch(() => {});
  }, [shortcutSettings.toggleMenuBar]);

  const setDesktopFocusMode = useCallback((enabled: boolean) => {
    setDesktopFocusModeState(enabled);
    writeDesktopFocusModePreference(enabled);
  }, []);

  const setDesktopFocusWidth = useCallback((width: DesktopFocusWidth) => {
    setDesktopFocusWidthState(width);
    writeDesktopFocusWidthPreference(width);
  }, []);

  const setNotebookSidebarCollapsed = useCallback((collapsed: boolean) => {
    setNotebookSidebarCollapsedState(collapsed);
    writeNotebookSidebarCollapsedPreference(collapsed);
  }, []);

  const setMemoListWidth = useCallback((width: number) => {
    const nextWidth = clampMemoListWidth(width);
    setMemoListWidthState(nextWidth);
    writeMemoListWidthPreference(nextWidth);
  }, []);

  const setNotebookSidebarWidth = useCallback((width: number) => {
    const nextWidth = clampNotebookSidebarWidth(width);
    setNotebookSidebarWidthState(nextWidth);
    writeNotebookSidebarWidthPreference(nextWidth);
  }, []);

  const resetMemoListWidth = useCallback(() => {
    setMemoListWidth(DEFAULT_MEMO_LIST_WIDTH_PX);
  }, [setMemoListWidth]);

  const resetNotebookSidebarWidth = useCallback(() => {
    setNotebookSidebarWidth(DEFAULT_NOTEBOOK_SIDEBAR_WIDTH_PX);
  }, [setNotebookSidebarWidth]);

  return {
    sidebar,
    updateSidebar,
    desktopFocusMode,
    desktopFocusWidth,
    imageCompressionEnabled,
    memoListWidth,
    notebookSidebarCollapsed,
    notebookSidebarWidth,
    resetMemoListWidth,
    resetNotebookSidebarWidth,
    setDesktopFocusMode,
    setDesktopFocusWidth,
    setNotebookSidebarCollapsed,
    setImageCompressionEnabled,
    setMemoListWidth,
    setNotebookSidebarWidth,
    setShortcutSettings,
    shortcutSettings,
  };
};
