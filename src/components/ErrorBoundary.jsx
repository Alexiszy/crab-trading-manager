import { Component } from "react";
import { loadRaw, loadCorruptRaw } from "../store.js";
import { todayISO } from "../format.js";

export class ErrorBoundary extends Component {
  state = { failed: false, message: "" };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  download = () => {
    try {
      const raw = loadRaw() ?? loadCorruptRaw();
      if (raw === null) {
        this.setState({ message: "本地没有可下载的账本。" });
        return;
      }
      const link = document.createElement("a");
      const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
      link.href = url;
      link.download = `螃蟹账本-紧急导出-${todayISO()}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      this.setState({ message: "读取失败，请保留本地数据并检查存储权限。" });
    }
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page">
        <h1>账本页面遇到了问题</h1>
        <p role="alert">请先下载本地原始数据，再重新加载。尚未保存的修改可能丢失。</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="primary" onClick={this.download}>下载本地原始数据</button>
          <button type="button" onClick={() => window.location.reload()}>重新加载</button>
        </div>
        <p role="status">{this.state.message}</p>
      </main>
    );
  }
}
