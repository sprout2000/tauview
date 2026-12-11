import { invoke } from "@tauri-apps/api/core";
import { type Event, listen } from "@tauri-apps/api/event";
import { dirname } from "@tauri-apps/api/path";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import { Empty } from "./Empty";
import { Grid } from "./Grid";
import { reload } from "./reload";
import { createRepeatGuard, REPEAT_GUARD_INTERVAL } from "./repeatGuard";
import { ToolBar } from "./ToolBar";
import { View } from "./View";

import "./App.scss";

// Windows ではメニューバーを出さず、同じメニューを右クリックで表示する。
// また WebView2 にフォーカスがあるとメニューのショートカットが届かないので、
// キー入力はフロントエンドで受け取る（メニューにはショートカットを表示するだけにしている）
const isWindows = navigator.userAgent.includes("Windows");
// 右クリックのメニューは Windows と macOS で出す（Linux は Wayland でポップアップが表示できないため出さない）
const isMac = navigator.userAgent.includes("Mac OS X");

type Payload = {
  message: string | null;
};

type FolderChanged = {
  dir: string;
  entries: string[];
  changed: string[];
};

const basename = (path: string) => path.replace(/.+(\/|\\)/, "");

export const App = () => {
  const [url, setUrl] = useState("");
  const [grid, setGrid] = useState(false);
  const [imgList, setImgList] = useState<string[]>([]);
  // 書き換えられたファイルの版（ファイル名ごと）。変わったら描き直す
  const [versions, setVersions] = useState<Record<string, number>>({});
  // 最後に読んだフォルダ内の画像。表示中の画像が消えたときに、次の画像を選ぶために使う
  const listRef = useRef<string[]>([]);

  // macOS・Linux ではメニューがショートカットを処理するので、キーを押し続けると
  // メニューの操作が何度も届く。グリッドの切り替えとゴミ箱への移動は続けて実行しない
  const gridGuard = useRef(createRepeatGuard(REPEAT_GUARD_INTERVAL));
  const removeGuard = useRef(createRepeatGuard(REPEAT_GUARD_INTERVAL));

  const readDir = useCallback(async () => {
    const dir = await dirname(url);
    const list: string[] = await invoke("get_entries", { dir });
    listRef.current = list;

    return list;
  }, [url]);

  const handleOpen = useCallback(() => {
    invoke("open_dialog")
      .then((fpath) => {
        if (typeof fpath === "string") {
          setUrl(fpath);
          setGrid(false);
        }
      })
      .catch((err) => console.log(`Error: ${err}`));
  }, []);

  const handleNext = useCallback(async () => {
    if (!url) return;

    const list = await readDir();
    if (!list || list.length === 0) {
      reload();
      return;
    }
    if (list.length === 1) return;

    const index = list.indexOf(url);
    if (index === list.length - 1 || index === -1) {
      setUrl(list[0]);
    } else {
      setUrl(list[index + 1]);
    }
  }, [url, readDir]);

  const handlePrev = useCallback(async () => {
    if (!url) return;

    const list = await readDir();
    if (!list || list.length === 0) {
      reload();
      return;
    }
    if (list.length === 1) return;

    const index = list.indexOf(url);
    if (index === 0) {
      setUrl(list[list.length - 1]);
    } else if (index === -1) {
      setUrl(list[0]);
    } else {
      setUrl(list[index - 1]);
    }
  }, [url, readDir]);

  const handleRemove = useCallback(async () => {
    if (!url) return;

    const list = await readDir();
    if (!list || list.length === 0) {
      reload();
      return;
    }

    const index = list.indexOf(url);
    await invoke("move_to_trash", { url }).catch((err) => {
      console.log(`Error in move_to_trash(): ${err}`);
      reload();
      return;
    });

    const newList = await readDir();
    if (!newList || newList.length === 0) {
      reload();
      return;
    }

    setImgList(newList);

    if (index > newList.length - 1) {
      setUrl(newList[0]);
    } else {
      setUrl(newList[index]);
    }
  }, [url, readDir]);

  const handleToggleGrid = useCallback(async () => {
    if (!url) return;

    const list = await readDir();
    if (!list || list.length === 0 || !list.includes(url)) {
      reload();
      return;
    }

    if (!grid) {
      setImgList(list);
      setGrid(true);
    } else {
      setGrid(false);
    }
  }, [grid, url, readDir]);

  const handleClickThumb = async (
    e: React.MouseEvent<HTMLButtonElement, MouseEvent>,
    item: string,
  ) => {
    e.stopPropagation();

    const list = await readDir();
    if (!list || list.length === 0 || !list.includes(item)) {
      reload();
      return;
    }

    setUrl(item);
    setGrid(false);
  };

  const handleClickBlank = async () => {
    const list = await readDir();
    if (!list || list.length === 0 || !list.includes(url)) {
      reload();
      return;
    }

    setGrid(false);
  };

  useEffect(() => {
    const unlisten = listen("menu-next", () => {
      if (grid) setGrid(false);
      handleNext();
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [handleNext, grid]);

  useEffect(() => {
    const unlisten = listen("menu-prev", () => {
      if (grid) setGrid(false);
      handlePrev();
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [handlePrev, grid]);

  useEffect(() => {
    const unlisten = listen("menu-grid", () => {
      if (!gridGuard.current()) return;
      handleToggleGrid();
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [handleToggleGrid]);

  useEffect(() => {
    const unlisten = listen("menu-remove", () => {
      if (!removeGuard.current()) return;
      handleRemove();
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [handleRemove]);

  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent(async (e) => {
      if (e.payload.type !== "drop") return;
      if (grid) return;

      const filepath = e.payload.paths[0];
      if (!filepath) return;

      const mimeSafe: boolean = await invoke("mime_check", { filepath });
      if (!mimeSafe) return;

      setUrl(filepath);
    });

    return () => {
      unlisten.then((f) => f());
    };
  }, [grid]);

  useEffect(() => {
    if (!isWindows) return;

    const toggleFullscreen = async () => {
      const currentWindow = getCurrentWindow();
      await currentWindow.setFullscreen(!(await currentWindow.isFullscreen()));
    };

    // メニューに表示しているショートカットと同じ割り当て（Alt+F4 は Windows が処理する）
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.metaKey) return;
      const key = e.key.toLowerCase();

      // キーを押し続けたときのリピートは、画像の移動（J・K）だけ受け付ける。
      // グリッドの切り替えやゴミ箱への移動などが連続で実行されないようにする
      if (e.repeat && key !== "j" && key !== "k") return;

      if (e.ctrlKey) {
        if (e.shiftKey) return;
        if (key === "o") {
          e.preventDefault();
          handleOpen();
        } else if (key === "m") {
          e.preventDefault();
          getCurrentWindow().minimize();
        }
        return;
      }

      if (e.shiftKey) return;
      switch (key) {
        case "j":
          if (grid) setGrid(false);
          handleNext();
          break;
        case "k":
          if (grid) setGrid(false);
          handlePrev();
          break;
        case "h":
          handleToggleGrid();
          break;
        case "delete":
          handleRemove();
          break;
        case "f11":
          e.preventDefault();
          toggleFullscreen();
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    grid,
    handleOpen,
    handleNext,
    handlePrev,
    handleToggleGrid,
    handleRemove,
  ]);

  useEffect(() => {
    // WebView 標準のコンテキストメニューは出さない。
    // Windows（メニューバーの代わり）と macOS では、アプリのメニューを出す（グリッド表示では出さない）
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (!(isWindows || isMac) || grid) return;

      invoke("show_context_menu").catch((err) =>
        console.log(`Error in show_context_menu(): ${err}`),
      );
    };

    window.addEventListener("contextmenu", handleContextMenu);
    return () => {
      window.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [grid]);

  useEffect(() => {
    // WebView 標準のドラッグ＆ドロップを無効にする
    const preventDefault = (e: globalThis.Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const events = ["drop", "dragover", "dragenter", "dragleave"];

    for (const type of events) {
      window.addEventListener(type, preventDefault);
    }
    return () => {
      for (const type of events) {
        window.removeEventListener(type, preventDefault);
      }
    };
  }, []);

  useEffect(() => {
    // 関連付けやコマンドライン引数で渡されたファイルを受け取る
    invoke<string | null>("frontend_ready")
      .then(async (filepath) => {
        if (!filepath) return;

        const mimeSafe: boolean = await invoke("mime_check", { filepath });
        if (mimeSafe) setUrl(filepath);
      })
      .catch((err) => console.log(`Error in frontend_ready(): ${err}`));
  }, []);

  useEffect(() => {
    const unlisten = listen("open", (e: Event<Payload>) => {
      const filepath = e.payload.message;
      if (!filepath) return;
      if (grid) setGrid(false);

      setUrl(filepath);
    });

    return () => {
      unlisten.then((f) => f());
    };
  }, [grid]);

  useEffect(() => {
    // 表示中の画像があるフォルダを Rust 側で監視する
    if (!url) return;

    dirname(url)
      .then((dir) => invoke("watch_folder", { dir }))
      .catch((err) => console.log(`Error in watch_folder(): ${err}`));
  }, [url]);

  useEffect(() => {
    // フォルダの変化を反映する
    const unlisten = listen(
      "folder-changed",
      async (e: Event<FolderChanged>) => {
        if (!url) return;
        const { dir, entries, changed } = e.payload;
        if (dir !== (await dirname(url))) return;

        const previous = listRef.current;
        listRef.current = entries;

        if (changed.length > 0) {
          setVersions((current) => {
            const next = { ...current };
            for (const name of changed) next[name] = (next[name] ?? 0) + 1;
            return next;
          });
        }

        if (grid) setImgList(entries);
        if (entries.includes(url)) return;

        // 表示中の画像が消えたら、同じ位置（なければ最後）の画像に移る
        if (entries.length === 0) {
          setGrid(false);
          setUrl("");
          return;
        }
        const index = Math.max(previous.indexOf(url), 0);
        setUrl(entries[Math.min(index, entries.length - 1)]);
      },
    );

    return () => {
      unlisten.then((f) => f());
    };
  }, [url, grid]);

  useEffect(() => {
    const currentWindow = getCurrentWindow();

    if (!url) {
      currentWindow.setTitle("Tauview");
    } else {
      currentWindow.setTitle(basename(url));
    }
  }, [url]);

  return (
    <div
      data-testid="container"
      className={grid ? "container grid" : "container"}
    >
      {grid ? (
        <Grid
          url={url}
          imgList={imgList}
          onClickBlank={handleClickBlank}
          onClickThumb={handleClickThumb}
          versions={versions}
        />
      ) : (
        <>
          <ToolBar
            onOpen={handleOpen}
            onPrev={handlePrev}
            onNext={handleNext}
            onRemove={handleRemove}
            onToggleGrid={handleToggleGrid}
          />
          <View url={url} version={versions[basename(url)] ?? 0} />
          {!url && <Empty onOpen={handleOpen} />}
        </>
      )}
    </div>
  );
};
