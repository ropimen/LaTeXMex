#!/bin/bash
# Makes engine/fonts.tar and engine/cjk.tar.
#   bash build/fonts.sh <folder with the packages> <output folder>
#
# The packages are the .tar.xz files of the TeX Live 2026 archive of 2026-12-28:
#   https://mirror.ctan.org/systems/texlive/tlnet/archive/<name>.tar.xz
# fandol is from https://texlive.info/tlnet-archive/2026/03/05/tlnet/archive/, which keeps older days.
#
# texmf-var/ in cjk.tar is not in a package. LuaLaTeX writes these files by itself when it first uses
# a Harano Aji font, which is slow. They are copied from the engine/cjk.tar that is already here.
# Without them everything works, but the first Japanese PDF takes longer.
set -e
export LC_ALL=C
here=$(cd "$(dirname "$0")" && pwd)
from=$(cd "$1" && pwd)
mkdir -p "$2"
to=$(cd "$2" && pwd)
work=$(mktemp -d "$to/work-XXXXXX")

add() { # <package> <tree>: its tex and fonts folders, without the files only needed to build fonts
  mkdir -p "$work/$1" "$work/$2"
  tar -xJf "$from/$1.tar.xz" -C "$work/$1"
  local root=$work/$1
  if [ -d "$root/texmf-dist" ]; then root=$root/texmf-dist; fi
  (cd "$root" && find . -type f \( -path './tex/*' -o -path './fonts/*' \) \
    ! -name '*.afm' ! -name '*.pfm' ! -name '*.mf' ! -name '*pk' | tar -cf - -T -) | tar -xf - -C "$work/$2"
}

pack() { # <tree> <file>
  (cd "$work/$1" && find . -type f | sed 's#^\./##' | sort > ../names &&
    tar --format=ustar --owner=0 --group=0 --numeric-owner --mtime='2026-12-28' -cf "$to/$2" -T ../names)
}

for package in newtx inconsolata stmaryrd doublestroke kastrup cyrillic lhcyr babel-russian; do add $package fonts; done
# Of lhcyr only the letter widths for T2A. Its hyphenation file forbids commercial distribution.
rm -r "$work/fonts/tex/latex/lhcyr" "$work/fonts/fonts/tfm/lhcyr/lh-t2b"
# Replaced by our own, which need only the letter sizes that are included
find "$work/fonts" \( -name t2acmr.fd -o -name t2acmss.fd -o -name t2acmtt.fd \) -delete
cp -r "$here/own/fonts/." "$work/fonts/"
pack fonts fonts.tar

for package in luatexja jlreq bxjscls zxjatype haranoaji xecjk ctex zhnumber fandol; do add $package cjk; done
rm -r "$work/cjk/fonts/tfm" "$work/cjk/fonts/vf" "$work/cjk/fonts/opentype/public/fandol/"FandolBraille*
cp -r "$here/own/cjk/." "$work/cjk/"
tar -xf "$here/../engine/cjk.tar" -C "$work/cjk" texmf-var
pack cjk cjk.tar

echo "Made $to/fonts.tar and $to/cjk.tar. The temporary folder $work can be deleted."
