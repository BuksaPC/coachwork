import { render } from 'preact';
import { App } from './ui/App';
import { AppErrorBoundary } from './ui/AppErrorBoundary';

render(<AppErrorBoundary><App /></AppErrorBoundary>, document.getElementById('app')!);
