# <img width="48" alt="leaves" src="https://github.com/sprout2000/leafview/assets/52094761/33fe888a-e1bc-4418-a3e6-effdbba7f828" /> Tauview

Minimalist image viewer based on [Leaflet.js](https://leafletjs.com/) and [Tauri](https://tauri.app/).

<img width="640" alt="Image by Frank Winkler from Pixabay" src="https://user-images.githubusercontent.com/52094761/227748216-a9c94a97-dfef-42b5-bce4-1df7a142d509.png">

_Image by <a href="https://pixabay.com/ja/users/frankwinkler-64960/?utm_source=link-attribution&amp;utm_medium=referral&amp;utm_campaign=image&amp;utm_content=540123">Frank Winkler</a> from <a href="https://pixabay.com/ja//?utm_source=link-attribution&amp;utm_medium=referral&amp;utm_campaign=image&amp;utm_content=540123">Pixabay</a>._

## :thumbsup: Features

- Pan & Wheel Zoom
- Browse the images in a folder
- Grid view
- File associations for supported image formats
- Right-click menu on Windows and macOS (Windows has no menu bar)

### Supported Formats

| Platform     | Formats                                                                   |
| :----------- | :------------------------------------------------------------------------ |
| All          | JPEG, PNG, GIF, WebP, BMP, ICO, SVG, TIFF, ICNS, JPEG XL, AVIF            |
| macOS (only) | HEIC, HEIF                                                                |
| macOS (only) | Camera RAW (CR2, CR3, NEF, ARW, DNG, ORF, RW2, RAF, PEF, etc.)            |

<img width="480" alt="Grid View mode" src="https://user-images.githubusercontent.com/52094761/211186666-f0c6b745-acdc-456e-be3f-84525249ba34.png">

## :inbox_tray: Download

You can download the latest version of _Tauview_ from the releases page here:<br />
[https://github.com/sprout2000/tauview/releases](https://github.com/sprout2000/tauview/releases)

### Linux

The `.deb` and `.rpm` packages need glibc 2.39 or later, WebKitGTK 4.1 and dav1d 1.4 or later (`libdav1d.so.7`).

| Package     | Distributions                                                                             |
| :---------- | :---------------------------------------------------------------------------------------- |
| `.deb`      | Ubuntu 24.04 or later, Debian 13 or later, and derivatives such as Linux Mint 22 or later |
| `.rpm`      | Fedora 42 or later                                                                        |
| `.AppImage` | Distributions with glibc 2.39 or later                                                    |

## :green_book: Usage

### :keyboard: Keyboard Shortcuts

|                         Key                         | Function         |
| :-------------------------------------------------: | :--------------- |
|                    <kbd>J</kbd>                     | Next Image       |
|                    <kbd>K</kbd>                     | Previous Image   |
|                    <kbd>H</kbd>                     | Toggle Grid View |
|                    <kbd>+</kbd>                     | Zoom In          |
|                    <kbd>-</kbd>                     | Zoom Out         |
|                    <kbd>0</kbd>                     | Reset Zoom       |
| <kbd>←</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>→</kbd> | Pan              |
|                  <kbd>Delete</kbd>                  | Move to Trash    |

### :computer_mouse: Mouse Operations

|    Mouse     | Function    |
| :----------: | :---------- |
|     Drag     | Pan         |
|    Wheel     | Zoom in/out |
| Double click | Reset zoom  |

## :hammer_and_wrench: Build

On Linux, AVIF images are decoded with the system dav1d library. Install its development files before building:

```sh
sudo apt install libdav1d-dev
```

## :test_tube: Testing

Run the frontend tests (Vitest) with coverage, and the Rust tests (`cargo test`):

```sh
# Frontend: prints the coverage and writes coverage/frontend/index.html
npm test

npm run test:rust
```

To see the Rust coverage as an HTML report (needs cargo-llvm-cov):

```sh
# Rust: coverage/rust/html/index.html
rustup component add llvm-tools-preview
cargo install cargo-llvm-cov
npm run coverage:rust
```

## :copyright: Copyright

Copyright (c) 2022-2026 sprout2000
