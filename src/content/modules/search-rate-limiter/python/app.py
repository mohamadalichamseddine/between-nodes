"""public-api: partners search the product catalogue (FastAPI)."""
from fastapi import Depends, FastAPI, Request, Response

from .config import load_rate_limit_config
from .rate_limit import rate_limit
from .search import router as search_router

app = FastAPI()


def limit_searches(request: Request, response: Response) -> None:
    # Read the limits on every request, so they can be changed without a redeploy.
    rate_limit(load_rate_limit_config())(request, response)


@app.get("/health")
def health():
    return {"ok": True}


app.include_router(search_router, prefix="/v1/search", dependencies=[Depends(limit_searches)])
