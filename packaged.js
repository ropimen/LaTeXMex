// The files in a folder of the extension itself: [path inside the folder, bytes]
export async function packagedFiles(name) {
  const root = await new Promise(resolve => chrome.runtime.getPackageDirectoryEntry(resolve));
  const top = await new Promise((resolve, reject) => root.getDirectory(name, {}, resolve, reject));
  const paths = [];
  const list = async (folder, prefix) => {
    const reader = folder.createReader();
    for (;;) { // it gives the files in portions
      const entries = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!entries.length) return;
      for (const entry of entries) {
        if (entry.isDirectory) await list(entry, prefix + entry.name + '/');
        else paths.push(prefix + entry.name);
      }
    }
  };
  await list(top, '');
  return Promise.all(paths.map(async path =>
    [path, new Uint8Array(await (await fetch(name + '/' + path.split('/').map(encodeURIComponent).join('/'))).arrayBuffer())]));
}

// The example paper, in a form that Folder can read. It has no folder on the disk to watch or reopen.
export async function exampleFolder() {
  const files = (await packagedFiles('example')).map(([path, bytes]) => {
    const file = new File([bytes], path, { lastModified: 0 });
    return [path, { kind: 'file', getFile: async () => file }];
  });
  return { name: 'Example', packaged: true, async *entries() { yield* files; } };
}
