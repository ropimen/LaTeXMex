// Says "something changed" 300 ms after the last change in the folder.
// It runs in a worker because Chrome slows down timers in hidden tabs.
// It doesn't say what changed: the page compares the files itself.
let timer;
const changed = () => {
  clearTimeout(timer);
  timer = setTimeout(() => postMessage('changed'), 300);
};

let polling;
const poll = () => { polling ??= setInterval(() => postMessage('changed'), 1000); };

onmessage = async ({ data: folder }) => {
  try {
    const observer = new FileSystemObserver(records => {
      if (records.some(record => record.type === 'errored')) poll();
      changed();
    });
    await observer.observe(folder, { recursive: true });
  } catch {
    poll();
  }
};
