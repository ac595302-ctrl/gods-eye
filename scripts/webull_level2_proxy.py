#!/usr/bin/env python3
"""Local Webull OpenAPI Level 2 bridge for God's Eye.

The React/Node app never receives the Webull app secret. Run this proxy on
localhost with the official Webull Python SDK installed, then set
WEBULL_LEVEL2_PROXY_URL=http://127.0.0.1:3766 in the Node app.
"""

from __future__ import annotations

import argparse
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse


def market_number(value: Any) -> float:
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.replace("$", "").replace(",", "").replace("%", "").strip())
        except ValueError:
            return 0.0
    return 0.0


def first_depth_array(payload: Any, keys: tuple[str, ...], seen: Optional[set[int]] = None) -> list[Any]:
    if seen is None:
        seen = set()
    if payload is None:
        return []
    payload_id = id(payload)
    if payload_id in seen:
        return []
    seen.add(payload_id)
    if isinstance(payload, list):
        for item in payload:
            found = first_depth_array(item, keys, seen)
            if found:
                return found
        return []
    if not isinstance(payload, dict):
        return []
    for key in keys:
        value = payload.get(key)
        if isinstance(value, list):
            return value
    for key in ("normalized", "data", "result", "quote", "quotes", "payload", "raw"):
        found = first_depth_array(payload.get(key), keys, seen)
        if found:
            return found
    return []


def normalize_orders(row: dict[str, Any]) -> list[dict[str, Any]]:
    raw_orders = row.get("orders") or row.get("order") or row.get("orderDetails") or []
    if not isinstance(raw_orders, list):
        return []
    orders = []
    for order in raw_orders[:12]:
        if not isinstance(order, dict):
            continue
        orders.append(
            {
                "mpid": str(order.get("mpid") or order.get("marketParticipant") or order.get("id") or "").strip(),
                "size": market_number(order.get("size") or order.get("qty") or order.get("quantity")),
            }
        )
    return [order for order in orders if order["mpid"] or order["size"]]


def normalize_depth_rows(payload: Any, side: str, depth: int) -> list[dict[str, Any]]:
    keys = (
        ("bids", "bid", "bidList", "buy", "buys", "bidQuotes")
        if side == "bid"
        else ("asks", "ask", "askList", "sell", "sells", "askQuotes")
    )
    rows = first_depth_array(payload, keys)
    normalized = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        price = market_number(row.get("price") or row.get("p") or row.get("bidPrice") or row.get("askPrice"))
        size = market_number(row.get("size") or row.get("qty") or row.get("quantity") or row.get("volume") or row.get("totalSize"))
        if price <= 0 or size <= 0:
            continue
        normalized.append(
            {
                "price": price,
                "size": size,
                "orders": normalize_orders(row),
                "broker": (row.get("broker") or row.get("brokers") or [])[:8]
                if isinstance(row.get("broker") or row.get("brokers") or [], list)
                else [],
            }
        )
    return normalized[:depth]


def normalize_payload(raw: Any, symbol: str, depth: int) -> dict[str, Any]:
    bids = normalize_depth_rows(raw, "bid", depth)
    asks = normalize_depth_rows(raw, "ask", depth)
    best_bid = bids[0]["price"] if bids else 0
    best_ask = asks[0]["price"] if asks else 0
    midpoint = ((best_bid + best_ask) / 2) if best_bid and best_ask else best_bid or best_ask or 0
    total_bid_size = sum(row["size"] for row in bids)
    total_ask_size = sum(row["size"] for row in asks)
    max_size = max([1, *[row["size"] for row in bids], *[row["size"] for row in asks]])
    levels = []
    for index in range(max(len(bids), len(asks))):
        bid = bids[index] if index < len(bids) else {}
        ask = asks[index] if index < len(asks) else {}
        bid_price = bid.get("price", 0)
        bid_size = bid.get("size", 0)
        ask_price = ask.get("price", 0)
        ask_size = ask.get("size", 0)
        levels.append(
            {
                "level": index + 1,
                "bidPrice": bid_price,
                "bidSize": bid_size,
                "bidValueUsd": bid_price * bid_size,
                "askPrice": ask_price,
                "askSize": ask_size,
                "askValueUsd": ask_price * ask_size,
                "bidPct": max(2, (bid_size / max_size) * 100),
                "askPct": max(2, (ask_size / max_size) * 100),
                "bidOrders": bid.get("orders", []),
                "askOrders": ask.get("orders", []),
            }
        )
    return {
        "symbol": symbol,
        "provider": "Webull OpenAPI Advanced Market Data",
        "sourceQuality": "observed" if levels else "entitlement-required",
        "depth": depth,
        "bestBid": best_bid,
        "bestAsk": best_ask,
        "midpoint": midpoint,
        "spread": (best_ask - best_bid) if best_bid and best_ask else 0,
        "spreadPct": (((best_ask - best_bid) / midpoint) * 100) if midpoint and best_bid and best_ask else 0,
        "totalBidSize": total_bid_size,
        "totalAskSize": total_ask_size,
        "imbalancePct": ((total_bid_size - total_ask_size) / (total_bid_size + total_ask_size) * 100)
        if total_bid_size + total_ask_size
        else 0,
        "levels": levels,
    }


def fetch_webull_quotes(symbol: str, depth: int, http_host: Optional[str]) -> tuple[int, Any]:
    try:
        from webull.core.client import ApiClient
        from webull.data.common.category import Category
        from webull.data.data_client import DataClient
    except Exception as exc:  # pragma: no cover - depends on local SDK install
        raise RuntimeError("Install the official SDK first: pip3 install --upgrade webull-openapi-python-sdk") from exc

    app_key = os.environ.get("WEBULL_APP_KEY", "").strip()
    app_secret = os.environ.get("WEBULL_APP_SECRET", "").strip()
    if not app_key or not app_secret:
        raise RuntimeError("WEBULL_APP_KEY and WEBULL_APP_SECRET must be set before starting the proxy.")

    api_client = ApiClient(app_key, app_secret, os.environ.get("WEBULL_REGION", "us"))
    resolved_http_host = http_host or os.environ.get("WEBULL_API_ENDPOINT") or "api.webull.com"
    if resolved_http_host:
        api_client.add_endpoint(os.environ.get("WEBULL_REGION", "us"), resolved_http_host)

    data_client = DataClient(api_client)
    response = data_client.market_data.get_quotes(symbol, Category.US_STOCK.name, depth=depth, overnight_required=True)
    status_code = getattr(response, "status_code", 200)
    try:
        return status_code, response.json()
    except Exception:
        return status_code, {"text": getattr(response, "text", "")}


class Level2Handler(BaseHTTPRequestHandler):
    server_version = "GodsEyeWebullLevel2/1.0"

    def send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "http://127.0.0.1:3000")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 - stdlib handler name
        parsed = urlparse(self.path)
        if parsed.path.rstrip("/") not in ("", "/level2", "/health"):
            self.send_json(404, {"ok": False, "error": "Not found"})
            return
        if parsed.path.rstrip("/") in ("", "/health"):
            self.send_json(
                200,
                {
                    "ok": True,
                    "service": "webull-level2-proxy",
                    "sdk": "webull-openapi-python-sdk",
                    "keysConfigured": bool(os.environ.get("WEBULL_APP_KEY") and os.environ.get("WEBULL_APP_SECRET")),
                },
            )
            return

        query = parse_qs(parsed.query)
        symbol = (query.get("symbol", [""])[0] or "").strip().upper()
        depth = max(1, min(50, int(query.get("depth", ["10"])[0] or "10")))
        http_host = (query.get("httpHost", [""])[0] or "").strip() or None
        if not symbol:
            self.send_json(400, {"ok": False, "error": "symbol is required"})
            return

        try:
            status_code, raw = fetch_webull_quotes(symbol, depth, http_host)
            normalized = normalize_payload(raw, symbol, depth)
            self.send_json(
                200 if status_code < 400 else status_code,
                {
                    "ok": status_code < 400,
                    "statusCode": status_code,
                    "raw": raw,
                    "normalized": normalized,
                },
            )
        except Exception as exc:
            self.send_json(500, {"ok": False, "error": str(exc)})

    def log_message(self, format: str, *args: Any) -> None:
        if os.environ.get("WEBULL_LEVEL2_PROXY_DEBUG") == "1":
            super().log_message(format, *args)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the local Webull Level 2 proxy for God's Eye.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("WEBULL_LEVEL2_PROXY_PORT", "3766")))
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Level2Handler)
    print(f"Webull Level 2 proxy listening on http://{args.host}:{args.port}/level2", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
