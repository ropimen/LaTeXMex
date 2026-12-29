// The window with the licences. The texts are files of the extension.
const LINKS = /https?:\/\/[^\s),;]*[^\s),;.]|licenses\/[\w.-]+\.txt|vendor\/pdfjs\/(?:\w+\/)?LICENSE\b|\bLICENSE\b/g;

export async function showLicences(file = 'THIRD_PARTY_LICENSES') {
  const window = document.getElementById('licences'), text = document.getElementById('licencetext');
  const first = file === 'THIRD_PARTY_LICENSES';
  const content = (first ? 'LaTeXMex is free software under the GNU Affero General Public License, version 3: see LICENSE.\n'
    + 'Source code: https://github.com/ropimen/LaTeXMex\n\n' : '')
    + await (await fetch(file)).text();
  text.replaceChildren();
  let end = 0;
  for (const { 0: target, index } of first ? content.matchAll(LINKS) : []) {
    const link = document.createElement('a');
    link.textContent = target;
    link.href = target;
    if (target.startsWith('http')) link.target = '_blank';
    else link.onclick = event => { event.preventDefault(); showLicences(target); };
    text.append(content.slice(end, index), link);
    end = index + target.length;
  }
  text.append(content.slice(end));
  text.scrollTop = 0;
  document.getElementById('licencesback').hidden = first;
  if (!window.open) window.showModal();
}
