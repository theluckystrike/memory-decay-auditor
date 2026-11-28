---
# Auth architecture decision
memory_type: decision
subject: auth-signing
confidence: high
last_verified: 2026-11-20
tags: [memory, architecture]
---
# Auth Token Signing

Use RS256 asymmetric keys rotated every 14 days for all API tokens.
