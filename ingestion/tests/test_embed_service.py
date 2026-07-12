"""Mocked-integration tests for the embedding service (`ingestion.embed`).

The OpenAI async client is replaced with a stub so we assert request shape and
result mapping without any network call."""
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from ingestion import embed


def _fake_response(vectors):
    return SimpleNamespace(data=[SimpleNamespace(embedding=v) for v in vectors])


@pytest.mark.asyncio
async def test_generate_embedding_sanitizes_and_maps(monkeypatch):
    create = AsyncMock(return_value=_fake_response([[0.1, 0.2, 0.3]]))
    monkeypatch.setattr(embed._client, "embeddings", SimpleNamespace(create=create))

    vec = await embed.generate_embedding("  ATmega\x00328  ")
    assert vec == [0.1, 0.2, 0.3]

    # NUL stripped + trimmed before the request; correct model used.
    _, kwargs = create.call_args
    assert kwargs["model"] == embed._EMBED_MODEL
    assert "\x00" not in kwargs["input"]
    assert kwargs["input"] == "ATmega328"


@pytest.mark.asyncio
async def test_embed_batch_returns_one_vector_per_input(monkeypatch):
    create = AsyncMock(return_value=_fake_response([[1.0], [2.0]]))
    monkeypatch.setattr(embed._client, "embeddings", SimpleNamespace(create=create))

    out = await embed._embed_batch(["a", "b"])
    assert out == [[1.0], [2.0]]
    _, kwargs = create.call_args
    assert kwargs["input"] == ["a", "b"]  # sanitized list preserved in order
