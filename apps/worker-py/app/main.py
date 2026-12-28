"""ArchFlow 计算服务。

M1 只提供健康检查。后续里程碑在此接入：
  M2  ezdxf 解析与平面布局、复用 CAD2SU 的 auto-manifest / audit-2d / verify
  M3  python-pptx 生成汇报文件、FFmpeg 合成视频
"""

from fastapi import FastAPI

app = FastAPI(title="ArchFlow Worker", docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
def health() -> dict[str, object]:
    return {"ok": True, "capabilities": []}
