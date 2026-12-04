import logging
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import jobs
from crawler import CrawlError, crawl, validate_url

logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(_):
    yield
    jobs.manager.shutdown()


app = FastAPI(lifespan=lifespan)
origins = [s.strip() for s in os.getenv('CRAWLER_FRONTEND_ORIGINS', 'http://127.0.0.1:8000,http://localhost:8000,http://127.0.0.1:5500,http://localhost:5500,https://gunu01.github.io').split(',') if s.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=['POST'], allow_headers=['Content-Type'])
slot = jobs.manager.slot
app.include_router(jobs.router(origins))


class CrawlRequest(BaseModel):
    url: str = Field(min_length=1, max_length=4096)


@app.post('/crawl', dependencies=[Depends(jobs.local_only(origins))])
def crawl_endpoint(body: CrawlRequest):
    if not slot.acquire(blocking=False):
        raise HTTPException(429, detail={'code': 'busy', 'message': '다른 수집 작업이 진행 중입니다.'})
    try:
        validate_url(body.url)
        return {'items': crawl(body.url)}
    except CrawlError as exc:
        error = {'code': exc.code, 'message': str(exc)}
        if exc.rows:
            return {'items': [{'title': r['title'], 'text': r['text']} for r in exc.rows], 'warning': error}
        status = 403 if exc.code in ('destination_denied', 'access_denied', 'anti_bot') else 504 if exc.code in ('operation_timeout', 'selector_timeout') else 502
        raise HTTPException(status, detail=error) from exc
    finally:
        slot.release()
