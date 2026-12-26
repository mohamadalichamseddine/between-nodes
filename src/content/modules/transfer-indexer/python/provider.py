"""A small client for the blockchain provider (JSON-RPC over HTTP)."""
from dataclasses import dataclass

import aiohttp


@dataclass
class Block:
    number: int
    timestamp: int           # seconds since 1970


@dataclass
class Log:
    block_number: int
    index: int               # its position in the block
    transaction_hash: str
    topics: list[str]
    data: str


class Provider:
    def __init__(self, url: str):
        self._url = url
        self._http = aiohttp.ClientSession(connector=aiohttp.TCPConnector(limit=0))    # 0 means no limit

    async def get_block_number(self) -> int:
        return int(await self._call("eth_blockNumber"), 16)

    async def get_logs(self, token: str, topic: str, from_block: int, to_block: int) -> list[Log]:
        wanted = {"address": token, "topics": [topic], "fromBlock": hex(from_block), "toBlock": hex(to_block)}
        return [
            Log(int(log["blockNumber"], 16), int(log["logIndex"], 16), log["transactionHash"], log["topics"], log["data"])
            for log in await self._call("eth_getLogs", wanted)
        ]

    async def get_block(self, number: int) -> Block:
        block = await self._call("eth_getBlockByNumber", hex(number), False)
        return Block(number, int(block["timestamp"], 16))

    async def _call(self, method: str, *params):
        body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        async with self._http.post(self._url, json=body) as response:
            response.raise_for_status()    # status 429, for example, becomes an exception
            return (await response.json())["result"]
