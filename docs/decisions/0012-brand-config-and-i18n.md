# 0012. Central brand configuration and i18n

Status: accepted · 2026-11-11

## Decision

Product name, domains and sender addresses come from src/config/brand.ts (environment variables). UI strings live in messages/<locale>.json through next-intl; Spanish first. Code, tables and technical docs are in English.

## Consequences

The commercial name and domain can change without touching components. A test fails if the brand is hardcoded anywhere.
