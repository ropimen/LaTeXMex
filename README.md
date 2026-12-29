# LaTeXMex

A live LaTeX viewer for Chrome. Open the folder of a paper, and the PDF updates by itself every time a file is saved, in any editor. LaTeX runs inside Chrome: nothing to install, nothing is uploaded, and the folder is only read.

LaTeXMex is vibe coded: I had the idea and made the decisions, and Claude Code wrote the viewer. The hard part, LaTeX itself, is the work of the TeX community, BusyTeX and TeXlyre. The code is open, so have a look.

## Install it

You need Chrome 133 or newer on a computer, and about 800 MB of free space.

1. On the [releases page](../../releases/latest), under **Assets**, download `LaTeXMex-1.0.0.zip` (350 MB). Don't take "Source code": the LaTeX engine is not in it.
2. Unzip it into a folder that can stay there. Chrome runs LaTeXMex from this folder.
3. Open `chrome://extensions` and switch on **Developer mode**.
4. Click **Load unpacked** and choose the unzipped folder, the one with `manifest.json` in it.

**To update:** unzip the new version over the old one in the same folder, then click the reload arrow of LaTeXMex on `chrome://extensions`.

## Use it

1. Click the LaTeXMex icon. If you don't see it, it is behind the puzzle piece next to the address bar.
2. Click **Open a new project** and choose the folder with your `.tex` files, or click **Try an example** first.
3. Allow Chrome to view the files. LaTeXMex can only read them, not change them.
4. Edit in the program you like, and save. The PDF updates by itself.

Next time, **Reopen** on the start page opens your last project.

## Good to know

- The main file is the one with `\documentclass`. If there are several, choose it in the bar at the top.
- **Errors don't stop the PDF.** A missing image becomes a placeholder, a missing file or unknown command is shown in red where it is used, and all problems are listed with file and line. Only a few errors, such as a bracket that is never closed, give no new PDF; then the last good one stays.
- **Keys:** Ctrl+F find, Ctrl+S save the PDF, Ctrl and + or - zoom, Ctrl+0 fit width. On a Mac, use ⌘ in place of Ctrl.
- **Double-click** text in the PDF to see its file and line, for example `sections/results.tex:12`. **Copy** takes it to VS Code: Ctrl+P, paste, Enter. It can be a line or so off.
- **Contents** appears when the PDF has bookmarks (`hyperref`).
- References work with BibTeX (`\bibliography`) and with `biblatex` (Biber or BibTeX).
- Glossaries, acronyms, symbol lists (`glossaries`, `nomencl`) and several indexes work. Glossaries that need `xindy` or `bib2gls` don't.
- pdfLaTeX is used, or XeLaTeX when the paper loads `fontspec` or similar. To choose, put `% !TeX program = xelatex` (or `lualatex`) at the top of the main file.
- **Fonts on your computer**, such as Arial or SimSun, are used when a paper names one with XeLaTeX or LuaLaTeX, for example `\setmainfont{Arial}`. The first time, click **Use this computer's fonts** in the yellow bar and allow it in Chrome. The fonts are only read, and stay on your computer. If you don't allow it, or the font is not on the computer, the most similar included font is shown, with a warning, and page breaks can differ. LuaLaTeX can need up to a minute to prepare some fonts, such as Calibri, for the first PDF after opening. A font file in the paper's folder works too: `\setmainfont{arial.ttf}`.
- **Chinese and Japanese** work with `ctex`, `ctexart`, `xeCJK`, `CJKutf8`, `luatexja`, `ltjsarticle`, `jlreq` and `bxjsarticle`. The fonts are Fandol and Harano Aji (`engine/cjk.tar`, loaded only when needed). Classes for pLaTeX, such as `jsarticle`, are shown with `ltjsarticle`, so line breaks can differ.
- **Russian** works with `\usepackage[russian]{babel}`. Greek needs XeLaTeX, `\setmainfont{LinLibertine_R.otf}` and `\usepackage[provide=*,greek]{babel}`.
- EPS images can't be shown. Save them as PDF or PNG.
- Most everyday packages are included. **"Package ... is not included"**: put its `.sty` file in the paper's folder, or in `tex/` here to have it for all papers, then reload LaTeXMex.
- Already in `tex/`: `IEEEtran` (class and BibTeX style), `algorithm`, `algorithmic`, `algpseudocode`, `algorithm2e`, `physics`, `mhchem`, and:
  - journal classes: `elsarticle`, `cas-sc`, `cas-dc` (Elsevier), `llncs` (Springer), `revtex4-1`, `revtex4-2` (physics), `aastex701`, `mnras` (astronomy), `acmart` (ACM), `apa7`
  - bibliography: `biblatex` styles `ieee`, `apa`, `nature`, `chicago`; `multibib`, `bibunits`
  - maths and science: `thmtools`, `derivative`, `diffcoeff`, `commath`, `tensor`, `accents`, `mathdots`, `bussproofs`, `complexity`, `cryptocode`, `quantikz`, `chemformula`, `nicematrix`
- Fonts added to those of the engine (`engine/fonts.tar`): `newtx`, `inconsolata`, `stmaryrd`, `dsfont`.
- `minted` shows code without colours, because they need an outside program. `listings` can do colours.

## Privacy

Nothing leaves your computer. See the [privacy policy](PRIVACY.md).

## Work on the code

The LaTeX engine is too big for the files here. Take the folder `engine` from the zip of the release and put it next to `manifest.json`. Then load this folder in Chrome as above. After a change, click the reload arrow on `chrome://extensions`.

There is no build step for the extension itself. The scripts in `build/` make the parts that were changed for LaTeXMex: `shrink-engine.js` the smaller engine, `fonts.sh` the font archives, and `package.ps1` the zip.

Questions and problems are welcome under [Issues](../../issues).

## Licence

LaTeXMex is free software under the GNU Affero General Public License, version 3: see `LICENSE`. The **Licences** button on the start page shows them all. The software included in it has its own licences: see `THIRD_PARTY_LICENSES` and the folder `licenses/`.
