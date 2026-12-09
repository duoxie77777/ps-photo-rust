import { useState } from "react";
import { App, Button, Modal, Progress, Tooltip } from "antd";
import { CloudDownloadOutlined } from "@ant-design/icons";
import { isTauri } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

/** 把未知异常转成可读文案 */
function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * 检查更新按钮（Tauri 官方 updater）：
 * 点击 → 拉取 latest.json 比对版本 → 有新版本弹窗 → 下载并静默安装 → 重启。
 * 浏览器（vite dev）里没有 IPC，按钮直接提示不支持，不抛错。
 */
function UpdateChecker() {
  const { message, modal } = App.useApp();
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const [update, setUpdate] = useState<Update | null>(null);
  const [percent, setPercent] = useState(0);
  const [downloading, setDownloading] = useState(false);

  const handleCheck = async () => {
    if (!isTauri()) {
      message.info("浏览器预览环境不支持自动更新，请在桌面版应用中使用");
      return;
    }
    setChecking(true);
    try {
      const result = await check();
      if (!result) {
        message.success("当前已是最新版本");
        return;
      }
      setUpdate(result);
      setPercent(0);
      setOpen(true);
    } catch (e) {
      message.error(`检查更新失败：${errText(e)}`);
    } finally {
      setChecking(false);
    }
  };

  const handleInstall = async () => {
    if (!update) return;
    setDownloading(true);
    setPercent(0);
    let total = 0;
    let downloaded = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            // 留 1% 给安装阶段，避免下载完进度条就停在 100% 却还在装
            setPercent(Math.min(99, Math.round((downloaded / total) * 100)));
          }
        } else if (event.event === "Finished") {
          setPercent(100);
        }
      });
      setDownloading(false);
      setOpen(false);
      modal.confirm({
        title: "更新已下载并安装",
        content: "需要重启应用才能使用新版本。",
        okText: "立即重启",
        cancelText: "稍后",
        onOk: () => relaunch(),
      });
    } catch (e) {
      setDownloading(false);
      message.error(`更新失败：${errText(e)}`);
    }
  };

  return (
    <>
      <Tooltip title="检查是否有新版本">
        <Button
          icon={<CloudDownloadOutlined />}
          loading={checking}
          onClick={handleCheck}
        >
          检查更新
        </Button>
      </Tooltip>
      <Modal
        open={open}
        title="发现新版本"
        okText="下载并安装"
        cancelText="稍后"
        confirmLoading={downloading}
        okButtonProps={{ disabled: downloading }}
        cancelButtonProps={{ disabled: downloading }}
        onOk={handleInstall}
        onCancel={() => {
          if (downloading) return;
          setOpen(false);
        }}
        maskClosable={!downloading}
        width={460}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <span style={{ color: "var(--text-secondary, #a5aab6)" }}>当前版本：</span>
            {update?.currentVersion ?? "-"}
            <span style={{ margin: "0 8px", color: "var(--text-secondary, #a5aab6)" }}>→</span>
            <b>{update?.version ?? "-"}</b>
          </div>
          {update?.body && (
            <div
              style={{
                maxHeight: 180,
                overflow: "auto",
                whiteSpace: "pre-wrap",
                fontSize: 13,
                lineHeight: 1.7,
                color: "var(--text-secondary, #a5aab6)",
              }}
            >
              {update.body}
            </div>
          )}
          {downloading && (
            <Progress
              percent={percent}
              size="small"
              status={percent >= 100 ? "success" : "active"}
              format={(p) => (p === 100 ? "安装中…" : `${p ?? 0}%`)}
            />
          )}
        </div>
      </Modal>
    </>
  );
}

export default UpdateChecker;
