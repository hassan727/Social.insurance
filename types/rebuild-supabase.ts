export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      company_accounts: {
        Row: {
          aliases: string[]
          category: string
          code: string
          created_at: string
          id: string
          is_active: boolean
          name: string
        }
        ComputedFields: never
        Insert: {
          aliases?: string[]
          category: string
          code: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
        }
        Update: {
          aliases?: string[]
          category?: string
          code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
        }
        Relationships: []
      }
      crm_operational_rules: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          created_by_label: string
          effective_from: string
          effective_to: string | null
          enabled: boolean
          field_key: string | null
          kind: string
          priority: string
          rule_id: string
          suggested_action: string
          title: string
          version: number
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          created_at?: string
          created_by_label: string
          effective_from?: string
          effective_to?: string | null
          enabled?: boolean
          field_key?: string | null
          kind: string
          priority?: string
          rule_id: string
          suggested_action: string
          title: string
          version: number
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          created_by_label?: string
          effective_from?: string
          effective_to?: string | null
          enabled?: boolean
          field_key?: string | null
          kind?: string
          priority?: string
          rule_id?: string
          suggested_action?: string
          title?: string
          version?: number
        }
        Relationships: []
      }
      crm_rule_findings: {
        Row: {
          detected_at: string
          employee_account_id: string | null
          employee_id: string | null
          evidence: NonNullable<Json>
          explanation: string
          fingerprint: string
          id: string
          priority: string
          related_work_item_id: string | null
          resolution_note: string | null
          resolved_at: string | null
          reviewed_by_label: string | null
          rule_id: string
          rule_version: number
          status: string
          suggested_action: string
          title: string
        }
        ComputedFields: never
        Insert: {
          detected_at?: string
          employee_account_id?: string | null
          employee_id?: string | null
          evidence?: NonNullable<Json>
          explanation: string
          fingerprint: string
          id?: string
          priority: string
          related_work_item_id?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          reviewed_by_label?: string | null
          rule_id: string
          rule_version: number
          status?: string
          suggested_action: string
          title: string
        }
        Update: {
          detected_at?: string
          employee_account_id?: string | null
          employee_id?: string | null
          evidence?: NonNullable<Json>
          explanation?: string
          fingerprint?: string
          id?: string
          priority?: string
          related_work_item_id?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          reviewed_by_label?: string | null
          rule_id?: string
          rule_version?: number
          status?: string
          suggested_action?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_rule_findings_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_rule_findings_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_rule_findings_related_work_item_id_fkey"
            columns: ["related_work_item_id"]
            isOneToOne: false
            referencedRelation: "crm_work_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_rule_findings_rule_id_rule_version_fkey"
            columns: ["rule_id", "rule_version"]
            isOneToOne: false
            referencedRelation: "crm_operational_rules"
            referencedColumns: ["rule_id", "version"]
          },
        ]
      }
      crm_work_item_events: {
        Row: {
          actor_label: string
          event_type: string
          from_value: string | null
          id: string
          occurred_at: string
          reason: string | null
          to_value: string | null
          work_item_id: string
        }
        ComputedFields: never
        Insert: {
          actor_label: string
          event_type: string
          from_value?: string | null
          id?: string
          occurred_at?: string
          reason?: string | null
          to_value?: string | null
          work_item_id: string
        }
        Update: {
          actor_label?: string
          event_type?: string
          from_value?: string | null
          id?: string
          occurred_at?: string
          reason?: string | null
          to_value?: string | null
          work_item_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_work_item_events_work_item_id_fkey"
            columns: ["work_item_id"]
            isOneToOne: false
            referencedRelation: "crm_work_items"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_work_items: {
        Row: {
          assigned_to_label: string | null
          closed_at: string | null
          created_at: string
          created_by_label: string
          description: string | null
          due_at: string | null
          employee_account_id: string | null
          employee_id: string | null
          id: string
          kind: string
          priority: string
          status: string
          title: string
          updated_at: string
          workflow_id: string
          workflow_version: number
        }
        ComputedFields: never
        Insert: {
          assigned_to_label?: string | null
          closed_at?: string | null
          created_at?: string
          created_by_label: string
          description?: string | null
          due_at?: string | null
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          kind: string
          priority?: string
          status: string
          title: string
          updated_at?: string
          workflow_id: string
          workflow_version: number
        }
        Update: {
          assigned_to_label?: string | null
          closed_at?: string | null
          created_at?: string
          created_by_label?: string
          description?: string | null
          due_at?: string | null
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          kind?: string
          priority?: string
          status?: string
          title?: string
          updated_at?: string
          workflow_id?: string
          workflow_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "crm_work_items_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_work_items_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_work_items_workflow_id_workflow_version_fkey"
            columns: ["workflow_id", "workflow_version"]
            isOneToOne: false
            referencedRelation: "crm_workflows"
            referencedColumns: ["workflow_id", "version"]
          },
        ]
      }
      crm_workflows: {
        Row: {
          created_at: string
          created_by_label: string
          definition: NonNullable<Json>
          effective_from: string
          effective_to: string | null
          is_active: boolean
          kind: string
          title: string
          version: number
          workflow_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by_label: string
          definition: NonNullable<Json>
          effective_from?: string
          effective_to?: string | null
          is_active?: boolean
          kind: string
          title: string
          version: number
          workflow_id: string
        }
        Update: {
          created_at?: string
          created_by_label?: string
          definition?: NonNullable<Json>
          effective_from?: string
          effective_to?: string | null
          is_active?: boolean
          kind?: string
          title?: string
          version?: number
          workflow_id?: string
        }
        Relationships: []
      }
      employee_accounts: {
        Row: {
          account_code: string
          actual_job: string | null
          actual_site: string | null
          address: string | null
          created_at: string
          department: string | null
          employee_code: string | null
          employee_id: string
          id: string
          interruption_date: string | null
          phone: string | null
          raw_work_status: string | null
          region: string | null
          salary_classification: string | null
          updated_at: string
          work_start_date: string | null
        }
        ComputedFields: never
        Insert: {
          account_code: string
          actual_job?: string | null
          actual_site?: string | null
          address?: string | null
          created_at?: string
          department?: string | null
          employee_code?: string | null
          employee_id: string
          id?: string
          interruption_date?: string | null
          phone?: string | null
          raw_work_status?: string | null
          region?: string | null
          salary_classification?: string | null
          updated_at?: string
          work_start_date?: string | null
        }
        Update: {
          account_code?: string
          actual_job?: string | null
          actual_site?: string | null
          address?: string | null
          created_at?: string
          department?: string | null
          employee_code?: string | null
          employee_id?: string
          id?: string
          interruption_date?: string | null
          phone?: string | null
          raw_work_status?: string | null
          region?: string | null
          salary_classification?: string | null
          updated_at?: string
          work_start_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_accounts_account_code_fkey"
            columns: ["account_code"]
            isOneToOne: false
            referencedRelation: "company_accounts"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "employee_accounts_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_bank_accounts: {
        Row: {
          account_opening_date: string | null
          bank_account_number: string | null
          bank_code: string
          company_name: string | null
          created_at: string
          customer_name_ar: string | null
          customer_name_en: string | null
          employee_account_id: string | null
          employee_id: string | null
          iban: string | null
          id: string
          mobile: string | null
          rim: string | null
          source_record_id: string
        }
        ComputedFields: never
        Insert: {
          account_opening_date?: string | null
          bank_account_number?: string | null
          bank_code: string
          company_name?: string | null
          created_at?: string
          customer_name_ar?: string | null
          customer_name_en?: string | null
          employee_account_id?: string | null
          employee_id?: string | null
          iban?: string | null
          id?: string
          mobile?: string | null
          rim?: string | null
          source_record_id: string
        }
        Update: {
          account_opening_date?: string | null
          bank_account_number?: string | null
          bank_code?: string
          company_name?: string | null
          created_at?: string
          customer_name_ar?: string | null
          customer_name_en?: string | null
          employee_account_id?: string | null
          employee_id?: string | null
          iban?: string | null
          id?: string
          mobile?: string | null
          rim?: string | null
          source_record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_bank_accounts_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_bank_accounts_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_bank_accounts_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: true
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_contradictions: {
        Row: {
          created_at: string
          current_observation_id: string | null
          employee_account_id: string | null
          employee_id: string | null
          field_key: string
          id: string
          proposed_observation_id: string | null
          resolution_note: string | null
          resolution_observation_id: string | null
          resolved_at: string | null
          reviewed_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_observation_id?: string | null
          employee_account_id?: string | null
          employee_id?: string | null
          field_key: string
          id?: string
          proposed_observation_id?: string | null
          resolution_note?: string | null
          resolution_observation_id?: string | null
          resolved_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          current_observation_id?: string | null
          employee_account_id?: string | null
          employee_id?: string | null
          field_key?: string
          id?: string
          proposed_observation_id?: string | null
          resolution_note?: string | null
          resolution_observation_id?: string | null
          resolved_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_contradictions_current_observation_id_fkey"
            columns: ["current_observation_id"]
            isOneToOne: false
            referencedRelation: "employee_field_observations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_contradictions_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_contradictions_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_contradictions_proposed_observation_id_fkey"
            columns: ["proposed_observation_id"]
            isOneToOne: false
            referencedRelation: "employee_field_observations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_contradictions_resolution_observation_id_fkey"
            columns: ["resolution_observation_id"]
            isOneToOne: false
            referencedRelation: "employee_field_observations"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_deductions: {
        Row: {
          amount: number | null
          beneficiary: string | null
          created_at: string
          deduction_type: string
          employee_account_id: string | null
          employee_id: string | null
          id: string
          source_record_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          beneficiary?: string | null
          created_at?: string
          deduction_type: string
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          source_record_id?: string | null
        }
        Update: {
          amount?: number | null
          beneficiary?: string | null
          created_at?: string
          deduction_type?: string
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          source_record_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_deductions_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_deductions_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_deductions_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_documents: {
        Row: {
          created_at: string
          document_status: string | null
          document_type: string
          employee_account_id: string | null
          employee_id: string
          expires_date: string | null
          id: string
          issued_date: string | null
          notes: string | null
          received_date: string | null
          source_record_id: string | null
          storage_path: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_status?: string | null
          document_type: string
          employee_account_id?: string | null
          employee_id: string
          expires_date?: string | null
          id?: string
          issued_date?: string | null
          notes?: string | null
          received_date?: string | null
          source_record_id?: string | null
          storage_path?: string | null
        }
        Update: {
          created_at?: string
          document_status?: string | null
          document_type?: string
          employee_account_id?: string | null
          employee_id?: string
          expires_date?: string | null
          id?: string
          issued_date?: string | null
          notes?: string | null
          received_date?: string | null
          source_record_id?: string | null
          storage_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_documents_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_documents_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_documents_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_field_observations: {
        Row: {
          created_at: string
          employee_account_id: string | null
          employee_id: string
          field_key: string
          id: string
          is_current: boolean
          review_status: string
          reviewed_at: string | null
          reviewed_by: string | null
          source_record_id: string
          value_json: Json | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_account_id?: string | null
          employee_id: string
          field_key: string
          id?: string
          is_current?: boolean
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_record_id: string
          value_json?: Json | null
        }
        Update: {
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string
          field_key?: string
          id?: string
          is_current?: boolean
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_record_id?: string
          value_json?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_field_observations_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_field_observations_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_field_observations_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_insurance_records: {
        Row: {
          account_code: string
          created_at: string
          crm: string | null
          employee_account_id: string | null
          employee_id: string | null
          id: string
          insurance_number: string | null
          insurance_start_date: string | null
          insurance_status_raw: string | null
          insured_job: string | null
          insured_wage: number | null
          notes: string | null
          record_date: string | null
          source_record_id: string
          supply_method: string | null
        }
        ComputedFields: never
        Insert: {
          account_code: string
          created_at?: string
          crm?: string | null
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          insurance_number?: string | null
          insurance_start_date?: string | null
          insurance_status_raw?: string | null
          insured_job?: string | null
          insured_wage?: number | null
          notes?: string | null
          record_date?: string | null
          source_record_id: string
          supply_method?: string | null
        }
        Update: {
          account_code?: string
          created_at?: string
          crm?: string | null
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          insurance_number?: string | null
          insurance_start_date?: string | null
          insurance_status_raw?: string | null
          insured_job?: string | null
          insured_wage?: number | null
          notes?: string | null
          record_date?: string | null
          source_record_id?: string
          supply_method?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_insurance_records_account_code_fkey"
            columns: ["account_code"]
            isOneToOne: false
            referencedRelation: "company_accounts"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "employee_insurance_records_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_insurance_records_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_insurance_records_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: true
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_notes: {
        Row: {
          body: string
          created_at: string
          created_by_label: string | null
          employee_account_id: string | null
          employee_id: string
          id: string
          note_type: string
          resolved_at: string | null
          resolved_by_label: string | null
          source_record_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          created_by_label?: string | null
          employee_account_id?: string | null
          employee_id: string
          id?: string
          note_type?: string
          resolved_at?: string | null
          resolved_by_label?: string | null
          source_record_id?: string | null
          status?: string
        }
        Update: {
          body?: string
          created_at?: string
          created_by_label?: string | null
          employee_account_id?: string | null
          employee_id?: string
          id?: string
          note_type?: string
          resolved_at?: string | null
          resolved_by_label?: string | null
          source_record_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_notes_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_notes_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_notes_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_requests: {
        Row: {
          created_at: string
          employee_account_id: string | null
          employee_id: string | null
          id: string
          notes: string | null
          received_by: string | null
          request_date: string | null
          request_status: string | null
          request_type: string | null
          source_record_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          notes?: string | null
          received_by?: string | null
          request_date?: string | null
          request_status?: string | null
          request_type?: string | null
          source_record_id?: string | null
        }
        Update: {
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          notes?: string | null
          received_by?: string | null
          request_date?: string | null
          request_status?: string | null
          request_type?: string | null
          source_record_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_requests_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_requests_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_requests_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_resignations: {
        Row: {
          created_at: string
          employee_account_id: string | null
          employee_id: string
          exit_type: string | null
          id: string
          insurance_status_raw: string | null
          insurance_supply_date: string | null
          insurance_supply_type: string | null
          last_work_day: string | null
          resignation_date: string | null
          source_record_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_account_id?: string | null
          employee_id: string
          exit_type?: string | null
          id?: string
          insurance_status_raw?: string | null
          insurance_supply_date?: string | null
          insurance_supply_type?: string | null
          last_work_day?: string | null
          resignation_date?: string | null
          source_record_id?: string | null
        }
        Update: {
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string
          exit_type?: string | null
          id?: string
          insurance_status_raw?: string | null
          insurance_supply_date?: string | null
          insurance_supply_type?: string | null
          last_work_day?: string | null
          resignation_date?: string | null
          source_record_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_resignations_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_resignations_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_resignations_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      employees: {
        Row: {
          created_at: string
          display_name: string | null
          id: string
          identity_status: string
          national_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          id?: string
          identity_status?: string
          national_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          id?: string
          identity_status?: string
          national_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      import_batches: {
        Row: {
          completed_at: string | null
          created_at: string
          file_name: string
          file_sha256: string | null
          id: string
          period_end: string | null
          period_start: string | null
          ready_rows: number
          rejected_rows: number
          review_rows: number
          source_definition_id: string
          status: string
          total_rows: number
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          file_name: string
          file_sha256?: string | null
          id?: string
          period_end?: string | null
          period_start?: string | null
          ready_rows?: number
          rejected_rows?: number
          review_rows?: number
          source_definition_id: string
          status?: string
          total_rows?: number
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          file_name?: string
          file_sha256?: string | null
          id?: string
          period_end?: string | null
          period_start?: string | null
          ready_rows?: number
          rejected_rows?: number
          review_rows?: number
          source_definition_id?: string
          status?: string
          total_rows?: number
        }
        Relationships: [
          {
            foreignKeyName: "import_batches_source_definition_id_fkey"
            columns: ["source_definition_id"]
            isOneToOne: false
            referencedRelation: "source_definitions"
            referencedColumns: ["id"]
          },
        ]
      }
      import_rows: {
        Row: {
          batch_id: string
          candidate_employee_ids: string[]
          created_at: string
          id: string
          identity_approved_at: string | null
          identity_approved_by: string | null
          identity_reason: string | null
          identity_status: string
          mapped_values: NonNullable<Json>
          raw_values: NonNullable<Json>
          reasons: string[]
          resolution_method: string | null
          resolved_employee_id: string | null
          row_status: string
          source_row_number: number
        }
        ComputedFields: never
        Insert: {
          batch_id: string
          candidate_employee_ids?: string[]
          created_at?: string
          id?: string
          identity_approved_at?: string | null
          identity_approved_by?: string | null
          identity_reason?: string | null
          identity_status?: string
          mapped_values?: NonNullable<Json>
          raw_values: NonNullable<Json>
          reasons?: string[]
          resolution_method?: string | null
          resolved_employee_id?: string | null
          row_status?: string
          source_row_number: number
        }
        Update: {
          batch_id?: string
          candidate_employee_ids?: string[]
          created_at?: string
          id?: string
          identity_approved_at?: string | null
          identity_approved_by?: string | null
          identity_reason?: string | null
          identity_status?: string
          mapped_values?: NonNullable<Json>
          raw_values?: NonNullable<Json>
          reasons?: string[]
          resolution_method?: string | null
          resolved_employee_id?: string | null
          row_status?: string
          source_row_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "import_rows_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "import_rows_resolved_employee_id_fkey"
            columns: ["resolved_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      insurance_form_movements: {
        Row: {
          created_at: string
          employee_account_id: string | null
          employee_id: string
          exit_reason: string | null
          form_type: string
          id: string
          movement_status: string
          notes: string | null
          required_date: string | null
          source_record_id: string | null
          submitted_date: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_account_id?: string | null
          employee_id: string
          exit_reason?: string | null
          form_type: string
          id?: string
          movement_status?: string
          notes?: string | null
          required_date?: string | null
          source_record_id?: string | null
          submitted_date?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string
          exit_reason?: string | null
          form_type?: string
          id?: string
          movement_status?: string
          notes?: string | null
          required_date?: string | null
          source_record_id?: string | null
          submitted_date?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "insurance_form_movements_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "insurance_form_movements_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "insurance_form_movements_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      insurance_invoice_entries: {
        Row: {
          account_code: string
          created_at: string
          employee_account_id: string | null
          employee_contribution: number | null
          employee_id: string | null
          employer_contribution: number | null
          id: string
          insurance_number: string | null
          insured_wage: number | null
          invoice_month: string
          raw_values: NonNullable<Json>
          source_record_id: string
          total_amount: number | null
        }
        ComputedFields: never
        Insert: {
          account_code: string
          created_at?: string
          employee_account_id?: string | null
          employee_contribution?: number | null
          employee_id?: string | null
          employer_contribution?: number | null
          id?: string
          insurance_number?: string | null
          insured_wage?: number | null
          invoice_month: string
          raw_values: NonNullable<Json>
          source_record_id: string
          total_amount?: number | null
        }
        Update: {
          account_code?: string
          created_at?: string
          employee_account_id?: string | null
          employee_contribution?: number | null
          employee_id?: string | null
          employer_contribution?: number | null
          id?: string
          insurance_number?: string | null
          insured_wage?: number | null
          invoice_month?: string
          raw_values?: NonNullable<Json>
          source_record_id?: string
          total_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "insurance_invoice_entries_account_code_fkey"
            columns: ["account_code"]
            isOneToOne: false
            referencedRelation: "company_accounts"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "insurance_invoice_entries_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "insurance_invoice_entries_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "insurance_invoice_entries_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: true
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      medical_records: {
        Row: {
          batch_label: string | null
          created_at: string
          employee_account_id: string | null
          employee_id: string | null
          form_111: string | null
          id: string
          issue_date: string | null
          medical_card: string | null
          notes: string | null
          private_medical: string | null
          received_date: string | null
          renewal_1: string | null
          renewal_2: string | null
          sent_date: string | null
          source_record_id: string | null
        }
        ComputedFields: never
        Insert: {
          batch_label?: string | null
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string | null
          form_111?: string | null
          id?: string
          issue_date?: string | null
          medical_card?: string | null
          notes?: string | null
          private_medical?: string | null
          received_date?: string | null
          renewal_1?: string | null
          renewal_2?: string | null
          sent_date?: string | null
          source_record_id?: string | null
        }
        Update: {
          batch_label?: string | null
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string | null
          form_111?: string | null
          id?: string
          issue_date?: string | null
          medical_card?: string | null
          notes?: string | null
          private_medical?: string | null
          received_date?: string | null
          renewal_1?: string | null
          renewal_2?: string | null
          sent_date?: string | null
          source_record_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "medical_records_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "medical_records_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "medical_records_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      payroll_entries: {
        Row: {
          account_code: string
          created_at: string
          employee_account_id: string | null
          employee_id: string | null
          id: string
          net_transfer: number | null
          payment_channels: NonNullable<Json>
          payroll_month: string
          raw_values: NonNullable<Json>
          salary_classification: string | null
          source_record_id: string
        }
        ComputedFields: never
        Insert: {
          account_code: string
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          net_transfer?: number | null
          payment_channels?: NonNullable<Json>
          payroll_month: string
          raw_values: NonNullable<Json>
          salary_classification?: string | null
          source_record_id: string
        }
        Update: {
          account_code?: string
          created_at?: string
          employee_account_id?: string | null
          employee_id?: string | null
          id?: string
          net_transfer?: number | null
          payment_channels?: NonNullable<Json>
          payroll_month?: string
          raw_values?: NonNullable<Json>
          salary_classification?: string | null
          source_record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payroll_entries_account_code_fkey"
            columns: ["account_code"]
            isOneToOne: false
            referencedRelation: "company_accounts"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "payroll_entries_employee_account_id_fkey"
            columns: ["employee_account_id"]
            isOneToOne: false
            referencedRelation: "employee_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payroll_entries_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payroll_entries_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: true
            referencedRelation: "source_records"
            referencedColumns: ["id"]
          },
        ]
      }
      source_definitions: {
        Row: {
          authority: string
          company_code: string
          created_at: string
          description: string
          field_schema: NonNullable<Json>
          id: string
          is_enabled: boolean
          source_kind: string
          spreadsheet_key: string
          tab_name: string
        }
        ComputedFields: never
        Insert: {
          authority: string
          company_code: string
          created_at?: string
          description?: string
          field_schema?: NonNullable<Json>
          id: string
          is_enabled?: boolean
          source_kind: string
          spreadsheet_key: string
          tab_name: string
        }
        Update: {
          authority?: string
          company_code?: string
          created_at?: string
          description?: string
          field_schema?: NonNullable<Json>
          id?: string
          is_enabled?: boolean
          source_kind?: string
          spreadsheet_key?: string
          tab_name?: string
        }
        Relationships: []
      }
      source_records: {
        Row: {
          accepted_at: string
          account_code: string | null
          employee_id: string | null
          id: string
          import_batch_id: string
          import_row_id: string
          raw_values: NonNullable<Json>
          source_definition_id: string
          source_file_name: string
          source_row_number: number
          source_tab_name: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          account_code?: string | null
          employee_id?: string | null
          id?: string
          import_batch_id: string
          import_row_id: string
          raw_values: NonNullable<Json>
          source_definition_id: string
          source_file_name: string
          source_row_number: number
          source_tab_name: string
        }
        Update: {
          accepted_at?: string
          account_code?: string | null
          employee_id?: string | null
          id?: string
          import_batch_id?: string
          import_row_id?: string
          raw_values?: NonNullable<Json>
          source_definition_id?: string
          source_file_name?: string
          source_row_number?: number
          source_tab_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_records_account_code_fkey"
            columns: ["account_code"]
            isOneToOne: false
            referencedRelation: "company_accounts"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "source_records_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "source_records_import_batch_id_fkey"
            columns: ["import_batch_id"]
            isOneToOne: false
            referencedRelation: "import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "source_records_import_row_id_fkey"
            columns: ["import_row_id"]
            isOneToOne: true
            referencedRelation: "import_rows"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "source_records_source_definition_id_fkey"
            columns: ["source_definition_id"]
            isOneToOne: false
            referencedRelation: "source_definitions"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      save_import_batch_preview: {
        Args: {
          p_company_code: string
          p_file_name: string
          p_file_sha256: string
          p_period_end: string | null
          p_period_start: string | null
          p_rows: Json
          p_sheet_name: string
          p_source_definition_id: string
        }
        Returns: Json
      }
      apply_import_identity_resolution: {
        Args: {
          p_batch_id: string
          p_updates: Json
        }
        Returns: Json
      }
      commit_import_batch: {
        Args: {
          p_batch_id: string
          p_actor_label?: string
        }
        Returns: Json
      }
      approve_import_new_person: {
        Args: {
          p_batch_id: string
          p_import_row_id: string
          p_actor_label?: string
        }
        Returns: Json
      }
      crm_create_work_item: {
        Args: {
          p_assigned_to_label?: string
          p_created_by_label: string
          p_description?: string
          p_due_at?: string
          p_employee_account_id?: string
          p_employee_id?: string
          p_kind: string
          p_priority: string
          p_title: string
          p_workflow_id: string
          p_workflow_version: number
        }
        Returns: {
          status: string
          work_item_id: string
        }[]
      }
      crm_publish_workflow_version: {
        Args: {
          p_actor_label: string
          p_definition: Json
          p_kind: string
          p_title: string
          p_workflow_id: string
        }
        Returns: {
          is_active: boolean
          kind: string
          version: number
          workflow_id: string
        }[]
      }
      crm_transition_work_item: {
        Args: {
          p_actor_label: string
          p_next_status: string
          p_reason?: string
          p_work_item_id: string
        }
        Returns: {
          event_id: string
          status: string
          updated_at: string
          work_item_id: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
