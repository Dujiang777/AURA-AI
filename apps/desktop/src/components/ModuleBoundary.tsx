import { Component, lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { ArrowLeft, RefreshCw, TriangleAlert } from 'lucide-react';

// React.lazy caches rejected promises. Keep each wrapper for one mount so
// retrying a failed module import starts a fresh load without reloading the app.
export function loadView<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  return function LazyView(props: P) {
    const [View] = useState(() => lazy(load));
    // The owner of the lazy type has to commit even on the first suspension.
    return <Suspense fallback={<div role="status" className="module-loading">正在打开…</div>}>
      <View {...props} />
    </Suspense>;
  };
}

type Props = { children: ReactNode; label: string; onHome: () => void };

export default class ModuleBoundary extends Component<Props> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <section className="module-failure" role="alert">
      <TriangleAlert size={27} />
      <h2>暂时无法显示{this.props.label}</h2>
      <p>可以重新打开此页面，也可以返回工作台继续处理其他任务。</p>
      <div>
        <button type="button" className="ghost-btn" onClick={this.props.onHome}><ArrowLeft size={15} />返回工作台</button>
        <button type="button" className="primary-btn" onClick={() => this.setState({ failed: false })}>
          <RefreshCw size={15} />重新打开
        </button>
      </div>
    </section>;
  }
}
