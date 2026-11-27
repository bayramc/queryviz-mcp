/**
 * Shapes returned by the QueryViz REST API (backend/app/schemas). Only the
 * fields this package reads are typed; responses are otherwise passed through
 * so new backend fields don't break older clients.
 */

export interface SearchResult {
  table_name: string;
  description: string | null;
  module_code: string;
  module_color?: string | null;
  category: string | null;
  rank?: number;
}

export interface CdsSearchResult {
  view_name: string;
  description: string | null;
  view_type: string | null;
  module_code: string | null;
  module_color?: string | null;
  rank?: number;
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
  cds_results: CdsSearchResult[];
  total: number;
  /** True when no table matched every word and the results match individual words instead. */
  partial_match?: boolean;
}

export interface FieldResponse {
  id: number;
  field_name: string;
  description: string | null;
  data_type: string | null;
  length: number | null;
  is_key: boolean;
}

export interface RelationshipResponse {
  id: number;
  source_table_name: string;
  target_table_name: string;
  relationship_type: string;
  source_fields: string[];
  target_fields: string[];
  cardinality: string | null;
}

export interface TableDetail {
  id: number;
  table_name: string;
  description: string | null;
  module_code: string;
  module_name: string;
  module_color?: string | null;
  category: string | null;
  delivery_class: string | null;
  fields: FieldResponse[];
  relationships: RelationshipResponse[];
}

export interface S4MappingDetail {
  id: number;
  ecc_table: string;
  ecc_table_description: string | null;
  module_code: string | null;
  module_name: string | null;
  s4_table: string;
  s4_table_description: string | null;
  mapping_type: string;
  notes: string | null;
  key_differences: string[] | null;
}

export interface TemplateSummary {
  id: number;
  slug: string;
  title: string;
  description: string | null;
  modules: string[];
  difficulty: string;
  tables_used: string[];
  is_free: boolean;
  sort_order: number;
}

export interface TemplateParameter {
  id: number;
  param_name: string;
  param_label: string;
  field_reference: string | null;
  data_type: string;
  is_required: boolean;
  default_value: string | null;
  placeholder: string | null;
  sort_order: number;
}

export interface JoinChainStep {
  from: string;
  to: string;
  join_type: string;
  on: { left: string; right: string }[];
  explanation?: string;
}

/** Sensitive fields are null when the caller has no access (non-free template, no account). */
export interface TemplateDetail extends TemplateSummary {
  join_chain: JoinChainStep[] | null;
  default_fields: unknown;
  where_patterns: unknown;
  gotchas: string[] | null;
  output_sql_template: string | null;
  output_abap_template: string | null;
  parameters: TemplateParameter[];
}

export interface GenerateQueryResponse {
  query: string;
  tables_used: string[];
  join_explanation: string;
  gotchas: string[];
  field_descriptions: Record<string, string>;
  parameters_used: Record<string, string>;
  /** Parameters the template has no placeholder for, with the condition to add by hand. */
  parameters_not_applied?: { name: string; value: string; field: string | null; how_to_apply: string }[];
  notes?: string[];
  output_format: string;
}
