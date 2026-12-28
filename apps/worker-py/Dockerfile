ARG BASE_REGISTRY=public.ecr.aws/docker/library
FROM ${BASE_REGISTRY}/python:3.12-slim
ARG PYPI_INDEX=https://pypi.org/simple
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir --index-url ${PYPI_INDEX} uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
# 版本与哈希以 uv.lock 为准，镜像源只影响下载地址
RUN uv export --frozen --no-dev -o /tmp/req.txt -q \
 && uv venv -q && uv pip install -q --require-hashes --index-url ${PYPI_INDEX} -r /tmp/req.txt
COPY app ./app
RUN useradd -u 1000 -m app
USER app
EXPOSE 8000
CMD [".venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
