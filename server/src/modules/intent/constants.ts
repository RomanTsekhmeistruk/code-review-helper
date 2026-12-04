/** Limits and policy knobs for the PR intent layer (chosen for v1, tune freely). */

export const INTENT_SCHEMA_NAME = 'IntentClassification';

/** Max sources read per PR (linked issue + spec files combined). */
export const MAX_SOURCES = 5;

/** Per-source character caps. */
export const MAX_PR_BODY_CHARS = 6000;
export const MAX_ISSUE_CHARS = 4000;
export const MAX_SPEC_CHARS = 6000;
/** Cap for the file list + hunk headers manifest. */
export const MAX_MANIFEST_CHARS = 8000;
/** Total budget for issue + spec text in one classifier prompt. */
export const MAX_SOURCE_TOTAL_CHARS = 14000;

/** Only these spec file extensions are read from the clone. */
export const ALLOWED_SPEC_EXTENSIONS = ['.md', '.mdx', '.txt'] as const;
/** Relative paths are only picked up from these top-level folders. */
export const SPEC_DIRS = ['specs', 'docs'] as const;

/** Confidence ceilings (the LLM's own confidence is clamped to these). */
export const CONFIDENCE_CAP_EMPTY_BODY = 0.5;
export const CONFIDENCE_CAP_UNAVAILABLE_SOURCES = 0.7;

export const REASON_EXTERNAL = 'external_not_fetched';
export const REASON_UNAVAILABLE = 'not_found_or_inaccessible';
