import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// MediaPipe WASM prints native TensorFlow Lite INFO logs (like XNNPACK CPU delegate)
// to Emscripten stderr (console.error). Route those informational lines to console.info.
const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const first = args[0];
  if (
    typeof first === 'string' &&
    (first.includes('Created TensorFlow Lite XNNPACK delegate') ||
      /^INFO:\s/i.test(first))
  ) {
    console.info(...args);
    return;
  }
  originalConsoleError(...args);
};

createRoot(document.getElementById('root')!).render(<App />);
