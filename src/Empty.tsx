import * as i18next from "i18next";
import { memo } from "react";
import icon from "../src-tauri/icons/128x128@2x.png";
import { FolderOpen } from "./icons/FolderOpen";

import "./Empty.scss";

type Props = {
  onOpen: () => void;
};

/** 画像を開いていないときに、ウィンドウの中央に出す案内 */
export const Empty = memo(({ onOpen }: Props) => (
  <div className="empty" data-testid="empty">
    <img className="logo" src={icon} alt="" draggable={false} />
    <p>{i18next.t("Drag and drop an image here")}</p>
    <button type="button" onClick={onOpen}>
      <FolderOpen />
      {i18next.t("Open...")}
    </button>
  </div>
));

Empty.displayName = "Empty";
