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
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      addresses: {
        Row: {
          address_line1: string
          address_line2: string | null
          city: string
          created_at: string
          id: string
          is_default: boolean | null
          latitude: number | null
          longitude: number | null
          pincode: string
          state: string
          type: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          address_line1: string
          address_line2?: string | null
          city: string
          created_at?: string
          id?: string
          is_default?: boolean | null
          latitude?: number | null
          longitude?: number | null
          pincode: string
          state: string
          type?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          address_line1?: string
          address_line2?: string | null
          city?: string
          created_at?: string
          id?: string
          is_default?: boolean | null
          latitude?: number | null
          longitude?: number | null
          pincode?: string
          state?: string
          type?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      cart_items: {
        Row: {
          availability_type: string | null
          available_days: string[] | null
          created_at: string
          family_member_id: string | null
          fasting_instruction: string | null
          fasting_required: boolean | null
          id: string
          lab_id: string | null
          lab_name: string | null
          package_id: string | null
          preparation_instruction: string | null
          preparation_required: boolean | null
          price: number | null
          quantity: number | null
          report_type: string | null
          sample_type: string | null
          test_id: string | null
          test_name: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          availability_type?: string | null
          available_days?: string[] | null
          created_at?: string
          family_member_id?: string | null
          fasting_instruction?: string | null
          fasting_required?: boolean | null
          id?: string
          lab_id?: string | null
          lab_name?: string | null
          package_id?: string | null
          preparation_instruction?: string | null
          preparation_required?: boolean | null
          price?: number | null
          quantity?: number | null
          report_type?: string | null
          sample_type?: string | null
          test_id?: string | null
          test_name?: string | null
          user_id: string
        }
        Update: {
          availability_type?: string | null
          available_days?: string[] | null
          created_at?: string
          family_member_id?: string | null
          fasting_instruction?: string | null
          fasting_required?: boolean | null
          id?: string
          lab_id?: string | null
          lab_name?: string | null
          package_id?: string | null
          preparation_instruction?: string | null
          preparation_required?: boolean | null
          price?: number | null
          quantity?: number | null
          report_type?: string | null
          sample_type?: string | null
          test_id?: string | null
          test_name?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cart_items_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "test_packages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cart_items_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "tests"
            referencedColumns: ["id"]
          },
        ]
      }
      client_errors: {
        Row: {
          app: string
          created_at: string
          id: string
          message: string
          path: string | null
          release: string | null
          stack: string | null
          user_agent: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          app: string
          created_at?: string
          id?: string
          message: string
          path?: string | null
          release?: string | null
          stack?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          app?: string
          created_at?: string
          id?: string
          message?: string
          path?: string | null
          release?: string | null
          stack?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      collection_calls: {
        Row: {
          answered_at: string | null
          caller_name: string | null
          caller_role: string
          created_at: string
          direction: string
          ended_at: string | null
          id: string
          lab_name: string | null
          lab_vendor_id: string | null
          link_id: string | null
          order_id: string
          room: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          answered_at?: string | null
          caller_name?: string | null
          caller_role?: string
          created_at?: string
          direction?: string
          ended_at?: string | null
          id?: string
          lab_name?: string | null
          lab_vendor_id?: string | null
          link_id?: string | null
          order_id: string
          room: string
          status?: string
          user_id: string
        }
        Update: {
          answered_at?: string | null
          caller_name?: string | null
          caller_role?: string
          created_at?: string
          direction?: string
          ended_at?: string | null
          id?: string
          lab_name?: string | null
          lab_vendor_id?: string | null
          link_id?: string | null
          order_id?: string
          room?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_calls_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "collection_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_calls_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      collection_codes: {
        Row: {
          code: string
          created_at: string
          failed_attempts: number
          locked_until: string | null
          order_id: string
          partner_name: string | null
          used_at: string | null
          used_late: boolean | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          failed_attempts?: number
          locked_until?: string | null
          order_id: string
          partner_name?: string | null
          used_at?: string | null
          used_late?: boolean | null
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string
          failed_attempts?: number
          locked_until?: string | null
          order_id?: string
          partner_name?: string | null
          used_at?: string | null
          used_late?: boolean | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_codes_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      collection_links: {
        Row: {
          created_at: string
          details: NonNullable<Json>
          expires_at: string
          id: string
          order_id: string
          partner_name: string | null
          revoked_at: string | null
          token: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          details?: NonNullable<Json>
          expires_at: string
          id?: string
          order_id: string
          partner_name?: string | null
          revoked_at?: string | null
          token: string
        }
        Update: {
          created_at?: string
          details?: NonNullable<Json>
          expires_at?: string
          id?: string
          order_id?: string
          partner_name?: string | null
          revoked_at?: string | null
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_links_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      diagnostic_centers: {
        Row: {
          address: string
          available_tests: Json | null
          bookings_on_hold: boolean
          city: string
          closing_time: string | null
          created_at: string
          delivery_fee_rules: Json | null
          ecg_available: boolean | null
          ecg_price: number | null
          email: string | null
          home_bp_price: number
          home_collection_available: boolean | null
          id: string
          is_active: boolean | null
          is_verified: boolean | null
          latitude: number | null
          logo_url: string | null
          longitude: number | null
          name: string
          offers: NonNullable<Json>
          offers_home_bp: boolean
          offers_home_ecg: boolean
          opening_time: string | null
          paused_until: string | null
          phone: string | null
          pincode: string
          pricing: Json | null
          rating: number | null
          reviews_count: number | null
          service_pincodes: string[]
          services: Json | null
          state: string
          updated_at: string
          vendor_id: string | null
        }
        ComputedFields: never
        Insert: {
          address: string
          available_tests?: Json | null
          bookings_on_hold?: boolean
          city: string
          closing_time?: string | null
          created_at?: string
          delivery_fee_rules?: Json | null
          ecg_available?: boolean | null
          ecg_price?: number | null
          email?: string | null
          home_bp_price?: number
          home_collection_available?: boolean | null
          id?: string
          is_active?: boolean | null
          is_verified?: boolean | null
          latitude?: number | null
          logo_url?: string | null
          longitude?: number | null
          name: string
          offers?: NonNullable<Json>
          offers_home_bp?: boolean
          offers_home_ecg?: boolean
          opening_time?: string | null
          paused_until?: string | null
          phone?: string | null
          pincode: string
          pricing?: Json | null
          rating?: number | null
          reviews_count?: number | null
          service_pincodes?: string[]
          services?: Json | null
          state: string
          updated_at?: string
          vendor_id?: string | null
        }
        Update: {
          address?: string
          available_tests?: Json | null
          bookings_on_hold?: boolean
          city?: string
          closing_time?: string | null
          created_at?: string
          delivery_fee_rules?: Json | null
          ecg_available?: boolean | null
          ecg_price?: number | null
          email?: string | null
          home_bp_price?: number
          home_collection_available?: boolean | null
          id?: string
          is_active?: boolean | null
          is_verified?: boolean | null
          latitude?: number | null
          logo_url?: string | null
          longitude?: number | null
          name?: string
          offers?: NonNullable<Json>
          offers_home_bp?: boolean
          offers_home_ecg?: boolean
          opening_time?: string | null
          paused_until?: string | null
          phone?: string | null
          pincode?: string
          pricing?: Json | null
          rating?: number | null
          reviews_count?: number | null
          service_pincodes?: string[]
          services?: Json | null
          state?: string
          updated_at?: string
          vendor_id?: string | null
        }
        Relationships: []
      }
      doctor_messages: {
        Row: {
          appointment_id: string | null
          attachment_url: string | null
          content: string | null
          created_at: string
          doctor_id: string | null
          id: string
          patient_user_id: string | null
          sender: string | null
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          attachment_url?: string | null
          content?: string | null
          created_at?: string
          doctor_id?: string | null
          id?: string
          patient_user_id?: string | null
          sender?: string | null
        }
        Update: {
          appointment_id?: string | null
          attachment_url?: string | null
          content?: string | null
          created_at?: string
          doctor_id?: string | null
          id?: string
          patient_user_id?: string | null
          sender?: string | null
        }
        Relationships: []
      }
      family_members: {
        Row: {
          age: string
          created_at: string
          custom_relationship: string | null
          full_name: string
          gender: string
          id: string
          phone: string
          relationship: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          age: string
          created_at?: string
          custom_relationship?: string | null
          full_name: string
          gender: string
          id?: string
          phone: string
          relationship: string
          updated_at?: string
          user_id: string
        }
        Update: {
          age?: string
          created_at?: string
          custom_relationship?: string | null
          full_name?: string
          gender?: string
          id?: string
          phone?: string
          relationship?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      favorite_labs: {
        Row: {
          created_at: string
          id: string
          lab_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          lab_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          lab_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "favorite_labs_lab_id_fkey"
            columns: ["lab_id"]
            isOneToOne: false
            referencedRelation: "diagnostic_centers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "favorite_labs_lab_id_fkey"
            columns: ["lab_id"]
            isOneToOne: false
            referencedRelation: "diagnostic_centers_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "favorite_labs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lab_booking_pauses: {
        Row: {
          created_at: string
          ends_at: string
          id: string
          missed_visits: number
          starts_at: string
          vendor_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ends_at: string
          id?: string
          missed_visits: number
          starts_at?: string
          vendor_id: string
        }
        Update: {
          created_at?: string
          ends_at?: string
          id?: string
          missed_visits?: number
          starts_at?: string
          vendor_id?: string
        }
        Relationships: []
      }
      lab_offers: {
        Row: {
          created_at: string
          discount_value: number
          end_date: string
          id: string
          is_active: boolean
          lab_id: string
          max_discount_cap: number | null
          min_order_amount: number
          start_date: string
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          discount_value?: number
          end_date: string
          id?: string
          is_active?: boolean
          lab_id: string
          max_discount_cap?: number | null
          min_order_amount?: number
          start_date: string
          type: string
        }
        Update: {
          created_at?: string
          discount_value?: number
          end_date?: string
          id?: string
          is_active?: boolean
          lab_id?: string
          max_discount_cap?: number | null
          min_order_amount?: number
          start_date?: string
          type?: string
        }
        Relationships: []
      }
      no_show_deliveries: {
        Row: {
          comment: string
          created_at: string
          delivered_at: string | null
          order_id: string
          reported_at: string
          updated_at: string
          vendor_id: string
        }
        ComputedFields: never
        Insert: {
          comment: string
          created_at?: string
          delivered_at?: string | null
          order_id: string
          reported_at?: string
          updated_at?: string
          vendor_id: string
        }
        Update: {
          comment?: string
          created_at?: string
          delivered_at?: string | null
          order_id?: string
          reported_at?: string
          updated_at?: string
          vendor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "no_show_deliveries_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          created_at: string
          family_member_id: string | null
          id: string
          order_id: string | null
          package_id: string | null
          price: number
          quantity: number | null
          test_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          family_member_id?: string | null
          id?: string
          order_id?: string | null
          package_id?: string | null
          price: number
          quantity?: number | null
          test_id?: string | null
        }
        Update: {
          created_at?: string
          family_member_id?: string | null
          id?: string
          order_id?: string | null
          package_id?: string | null
          price?: number
          quantity?: number | null
          test_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "test_packages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "tests"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          accepted_at: string | null
          address_id: string | null
          call_status: string | null
          call_status_at: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          client_idempotency_key: string | null
          collection_fee: number | null
          consult_rated_at: string | null
          collector_rated_at: string | null
          collector_rating: number | null
          collector_rating_note: string | null
          lab_rated_at: string | null
          lab_rating: number | null
          lab_rating_note: string | null
          consult_rating: number | null
          consult_review: string | null
          coupon_code: string | null
          created_at: string
          delivery_partner_name: string | null
          delivery_partner_phone: string | null
          discount: number | null
          escalated_at: string | null
          escalation_comment: string | null
          family_member_id: string | null
          id: string
          is_escalated: boolean
          lab_amount: number | null
          lab_name: string | null
          late_until: string | null
          meet_link: string | null
          on_the_way_at: string | null
          order_number: string | null
          partner_assigned_at: string | null
          payment_method: string | null
          payment_recorded_at: string | null
          payment_recorded_by: string | null
          payment_status: string | null
          phlebotomist_id: string | null
          platform_fee: number | null
          prescription: Json | null
          repeat_requested_at: string | null
          repeat_sample_count: number
          repeat_sample_reason: string | null
          report_ready_at: string | null
          report_url: string | null
          reschedule_count: number
          rescheduled_at: string | null
          sample_collected_at: string | null
          scheduled_date: string | null
          scheduled_time_slot: string | null
          special_instructions: string | null
          status: string | null
          subtotal: number
          test_name: string | null
          total: number
          updated_at: string
          user_id: string
          vendor_id: string | null
          visit_group_id: string | null
          customer_can_change_order: boolean | null
        }
        ComputedFields: "customer_can_change_order"
        Insert: {
          accepted_at?: string | null
          address_id?: string | null
          call_status?: string | null
          call_status_at?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          client_idempotency_key?: string | null
          collection_fee?: number | null
          consult_rated_at?: string | null
          collector_rated_at?: string | null
          collector_rating?: number | null
          collector_rating_note?: string | null
          lab_rated_at?: string | null
          lab_rating?: number | null
          lab_rating_note?: string | null
          consult_rating?: number | null
          consult_review?: string | null
          coupon_code?: string | null
          created_at?: string
          delivery_partner_name?: string | null
          delivery_partner_phone?: string | null
          discount?: number | null
          escalated_at?: string | null
          escalation_comment?: string | null
          family_member_id?: string | null
          id?: string
          is_escalated?: boolean
          lab_amount?: number | null
          lab_name?: string | null
          late_until?: string | null
          meet_link?: string | null
          on_the_way_at?: string | null
          order_number?: string | null
          partner_assigned_at?: string | null
          payment_method?: string | null
          payment_recorded_at?: string | null
          payment_recorded_by?: string | null
          payment_status?: string | null
          phlebotomist_id?: string | null
          platform_fee?: number | null
          prescription?: Json | null
          repeat_requested_at?: string | null
          repeat_sample_count?: number
          repeat_sample_reason?: string | null
          report_ready_at?: string | null
          report_url?: string | null
          reschedule_count?: number
          rescheduled_at?: string | null
          sample_collected_at?: string | null
          scheduled_date?: string | null
          scheduled_time_slot?: string | null
          special_instructions?: string | null
          status?: string | null
          subtotal?: number
          test_name?: string | null
          total?: number
          updated_at?: string
          user_id: string
          vendor_id?: string | null
          visit_group_id?: string | null
        }
        Update: {
          accepted_at?: string | null
          address_id?: string | null
          call_status?: string | null
          call_status_at?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          client_idempotency_key?: string | null
          collection_fee?: number | null
          consult_rated_at?: string | null
          collector_rated_at?: string | null
          collector_rating?: number | null
          collector_rating_note?: string | null
          lab_rated_at?: string | null
          lab_rating?: number | null
          lab_rating_note?: string | null
          consult_rating?: number | null
          consult_review?: string | null
          coupon_code?: string | null
          created_at?: string
          delivery_partner_name?: string | null
          delivery_partner_phone?: string | null
          discount?: number | null
          escalated_at?: string | null
          escalation_comment?: string | null
          family_member_id?: string | null
          id?: string
          is_escalated?: boolean
          lab_amount?: number | null
          lab_name?: string | null
          late_until?: string | null
          meet_link?: string | null
          on_the_way_at?: string | null
          order_number?: string | null
          partner_assigned_at?: string | null
          payment_method?: string | null
          payment_recorded_at?: string | null
          payment_recorded_by?: string | null
          payment_status?: string | null
          phlebotomist_id?: string | null
          platform_fee?: number | null
          prescription?: Json | null
          repeat_requested_at?: string | null
          repeat_sample_count?: number
          repeat_sample_reason?: string | null
          report_ready_at?: string | null
          report_url?: string | null
          reschedule_count?: number
          rescheduled_at?: string | null
          sample_collected_at?: string | null
          scheduled_date?: string | null
          scheduled_time_slot?: string | null
          special_instructions?: string | null
          status?: string | null
          subtotal?: number
          test_name?: string | null
          total?: number
          updated_at?: string
          user_id?: string
          vendor_id?: string | null
          visit_group_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_address_id_fkey"
            columns: ["address_id"]
            isOneToOne: false
            referencedRelation: "addresses"
            referencedColumns: ["id"]
          },
        ]
      }
      package_tests: {
        Row: {
          package_id: string
          test_id: string
        }
        ComputedFields: never
        Insert: {
          package_id: string
          test_id: string
        }
        Update: {
          package_id?: string
          test_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "package_tests_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "test_packages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_tests_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "tests"
            referencedColumns: ["id"]
          },
        ]
      }
      partner_delivery_issues: {
        Row: {
          attempts: number
          delivered_at: string | null
          first_failed_at: string
          lab_name: string | null
          last_error: string | null
          last_status_code: number | null
          last_tried_at: string
          line_items: Json | null
          order_id: string
          order_number: string | null
          status: string
          updated_at: string
          vendor_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          delivered_at?: string | null
          first_failed_at?: string
          lab_name?: string | null
          last_error?: string | null
          last_status_code?: number | null
          last_tried_at?: string
          line_items?: Json | null
          order_id: string
          order_number?: string | null
          status?: string
          updated_at?: string
          vendor_id?: string | null
        }
        Update: {
          attempts?: number
          delivered_at?: string | null
          first_failed_at?: string
          lab_name?: string | null
          last_error?: string | null
          last_status_code?: number | null
          last_tried_at?: string
          line_items?: Json | null
          order_id?: string
          order_number?: string | null
          status?: string
          updated_at?: string
          vendor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "partner_delivery_issues_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      phlebotomists: {
        Row: {
          created_at: string
          current_latitude: number | null
          current_longitude: number | null
          experience_years: number | null
          id: string
          is_available: boolean | null
          name: string
          phone: string | null
          photo_url: string | null
          rating: number | null
          reviews_count: number | null
          verification_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_latitude?: number | null
          current_longitude?: number | null
          experience_years?: number | null
          id?: string
          is_available?: boolean | null
          name: string
          phone?: string | null
          photo_url?: string | null
          rating?: number | null
          reviews_count?: number | null
          verification_id?: string | null
        }
        Update: {
          created_at?: string
          current_latitude?: number | null
          current_longitude?: number | null
          experience_years?: number | null
          id?: string
          is_available?: boolean | null
          name?: string
          phone?: string | null
          photo_url?: string | null
          rating?: number | null
          reviews_count?: number | null
          verification_id?: string | null
        }
        Relationships: []
      }
      prescriptions: {
        Row: {
          advice: string | null
          appointment_id: string | null
          attachment_url: string | null
          created_at: string
          diagnosis: string | null
          doctor_id: string | null
          id: string
          medicines: string | null
          patient_name: string | null
          patient_phone: string | null
          patient_user_id: string | null
          source: string | null
        }
        ComputedFields: never
        Insert: {
          advice?: string | null
          appointment_id?: string | null
          attachment_url?: string | null
          created_at?: string
          diagnosis?: string | null
          doctor_id?: string | null
          id?: string
          medicines?: string | null
          patient_name?: string | null
          patient_phone?: string | null
          patient_user_id?: string | null
          source?: string | null
        }
        Update: {
          advice?: string | null
          appointment_id?: string | null
          attachment_url?: string | null
          created_at?: string
          diagnosis?: string | null
          doctor_id?: string | null
          id?: string
          medicines?: string | null
          patient_name?: string | null
          patient_phone?: string | null
          patient_user_id?: string | null
          source?: string | null
        }
        Relationships: []
      }
      products: {
        Row: {
          availability: boolean
          availability_type: string | null
          available_days: string[] | null
          category: string | null
          created_at: string
          description: string | null
          fasting_instruction: string | null
          fasting_required: boolean | null
          id: string
          name: string | null
          preparation_instruction: string | null
          preparation_required: boolean | null
          prescription_required: boolean
          price: number
          product_name: string
          report_time: string | null
          report_type: string | null
          sample_type: string | null
          test_id: string | null
          updated_at: string
          vendor_id: string
        }
        ComputedFields: never
        Insert: {
          availability?: boolean
          availability_type?: string | null
          available_days?: string[] | null
          category?: string | null
          created_at?: string
          description?: string | null
          fasting_instruction?: string | null
          fasting_required?: boolean | null
          id?: string
          name?: string | null
          preparation_instruction?: string | null
          preparation_required?: boolean | null
          prescription_required?: boolean
          price?: number
          product_name: string
          report_time?: string | null
          report_type?: string | null
          sample_type?: string | null
          test_id?: string | null
          updated_at?: string
          vendor_id: string
        }
        Update: {
          availability?: boolean
          availability_type?: string | null
          available_days?: string[] | null
          category?: string | null
          created_at?: string
          description?: string | null
          fasting_instruction?: string | null
          fasting_required?: boolean | null
          id?: string
          name?: string | null
          preparation_instruction?: string | null
          preparation_required?: boolean | null
          prescription_required?: boolean
          price?: number
          product_name?: string
          report_time?: string | null
          report_type?: string | null
          sample_type?: string | null
          test_id?: string | null
          updated_at?: string
          vendor_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          blood_group: string | null
          created_at: string
          date_of_birth: string | null
          email: string | null
          full_name: string | null
          gender: string | null
          id: string
          phone: string | null
          updated_at: string
          wallet_balance: number
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          blood_group?: string | null
          created_at?: string
          date_of_birth?: string | null
          email?: string | null
          full_name?: string | null
          gender?: string | null
          id: string
          phone?: string | null
          updated_at?: string
          wallet_balance?: number
        }
        Update: {
          avatar_url?: string | null
          blood_group?: string | null
          created_at?: string
          date_of_birth?: string | null
          email?: string | null
          full_name?: string | null
          gender?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
          wallet_balance?: number
        }
        Relationships: []
      }
      push_devices: {
        Row: {
          app_version: string | null
          created_at: string
          last_seen_at: string
          platform: string
          token: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string | null
          created_at?: string
          last_seen_at?: string
          platform?: string
          token: string
          user_id: string
        }
        Update: {
          app_version?: string | null
          created_at?: string
          last_seen_at?: string
          platform?: string
          token?: string
          user_id?: string
        }
        Relationships: []
      }
      referrals: {
        Row: {
          created_at: string
          id: string
          referred_id: string
          referrer_id: string
          reward_amount: number | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          referred_id: string
          referrer_id: string
          reward_amount?: number | null
          status?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          referred_id?: string
          referrer_id?: string
          reward_amount?: number | null
          status?: string | null
        }
        Relationships: []
      }
      reports: {
        Row: {
          abnormal_count: number | null
          ai_recommendations: Json | null
          ai_summary: string | null
          created_at: string
          family_member_id: string | null
          generated_at: string | null
          id: string
          lab_name: string | null
          order_id: string | null
          parameters: Json | null
          pdf_url: string | null
          risk_level: string | null
          status: string | null
          test_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          abnormal_count?: number | null
          ai_recommendations?: Json | null
          ai_summary?: string | null
          created_at?: string
          family_member_id?: string | null
          generated_at?: string | null
          id?: string
          lab_name?: string | null
          order_id?: string | null
          parameters?: Json | null
          pdf_url?: string | null
          risk_level?: string | null
          status?: string | null
          test_id?: string | null
          user_id: string
        }
        Update: {
          abnormal_count?: number | null
          ai_recommendations?: Json | null
          ai_summary?: string | null
          created_at?: string
          family_member_id?: string | null
          generated_at?: string | null
          id?: string
          lab_name?: string | null
          order_id?: string | null
          parameters?: Json | null
          pdf_url?: string | null
          risk_level?: string | null
          status?: string | null
          test_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reports_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_test_id_fkey"
            columns: ["test_id"]
            isOneToOne: false
            referencedRelation: "tests"
            referencedColumns: ["id"]
          },
        ]
      }
      rewards: {
        Row: {
          created_at: string
          id: string
          referral_code: string | null
          referral_count: number | null
          total_points: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          referral_code?: string | null
          referral_count?: number | null
          total_points?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          referral_code?: string | null
          referral_count?: number | null
          total_points?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      serviceable_pincodes: {
        Row: {
          city: string | null
          created_at: string | null
          id: string
          is_active: boolean | null
          pincode: string
          state: string | null
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          pincode: string
          state?: string | null
        }
        Update: {
          city?: string | null
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          pincode?: string
          state?: string | null
        }
        Relationships: []
      }
      subscription_purchase_attempts: {
        Row: {
          created_at: string
          id: string
          idempotency_key: string
          response: Json | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          idempotency_key: string
          response?: Json | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          idempotency_key?: string
          response?: Json | null
          user_id?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          amount_paid: number
          created_at: string
          end_date: string
          id: string
          is_auto_renew: boolean
          membership_type: string
          start_date: string
          status: string
          subscriber_name: string | null
          subscriber_type: string
          subscription_plan: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_paid: number
          created_at?: string
          end_date: string
          id?: string
          is_auto_renew?: boolean
          membership_type?: string
          start_date?: string
          status?: string
          subscriber_name?: string | null
          subscriber_type?: string
          subscription_plan: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_paid?: number
          created_at?: string
          end_date?: string
          id?: string
          is_auto_renew?: boolean
          membership_type?: string
          start_date?: string
          status?: string
          subscriber_name?: string | null
          subscriber_type?: string
          subscription_plan?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      test_categories: {
        Row: {
          created_at: string
          description: string | null
          icon: string | null
          id: string
          is_active: boolean | null
          name: string
          sort_order: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          icon?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          sort_order?: number | null
        }
        Update: {
          created_at?: string
          description?: string | null
          icon?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          sort_order?: number | null
        }
        Relationships: []
      }
      test_packages: {
        Row: {
          age_group: string
          category: string | null
          color: string | null
          created_at: string
          description: string | null
          diagnostic_center_id: string | null
          discount_percent: number | null
          fasting_hours: number | null
          gender: string
          icon: string | null
          id: string
          included_tests: NonNullable<Json>
          is_active: boolean | null
          is_popular: boolean | null
          name: string
          original_price: number | null
          price: number
          report_hours: number | null
          sample_type: string | null
          tests_count: number | null
        }
        ComputedFields: never
        Insert: {
          age_group?: string
          category?: string | null
          color?: string | null
          created_at?: string
          description?: string | null
          diagnostic_center_id?: string | null
          discount_percent?: number | null
          fasting_hours?: number | null
          gender?: string
          icon?: string | null
          id?: string
          included_tests?: NonNullable<Json>
          is_active?: boolean | null
          is_popular?: boolean | null
          name: string
          original_price?: number | null
          price: number
          report_hours?: number | null
          sample_type?: string | null
          tests_count?: number | null
        }
        Update: {
          age_group?: string
          category?: string | null
          color?: string | null
          created_at?: string
          description?: string | null
          diagnostic_center_id?: string | null
          discount_percent?: number | null
          fasting_hours?: number | null
          gender?: string
          icon?: string | null
          id?: string
          included_tests?: NonNullable<Json>
          is_active?: boolean | null
          is_popular?: boolean | null
          name?: string
          original_price?: number | null
          price?: number
          report_hours?: number | null
          sample_type?: string | null
          tests_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "test_packages_diagnostic_center_id_fkey"
            columns: ["diagnostic_center_id"]
            isOneToOne: false
            referencedRelation: "diagnostic_centers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "test_packages_diagnostic_center_id_fkey"
            columns: ["diagnostic_center_id"]
            isOneToOne: false
            referencedRelation: "diagnostic_centers_public"
            referencedColumns: ["id"]
          },
        ]
      }
      tests: {
        Row: {
          category_id: string | null
          created_at: string
          description: string | null
          discount_percent: number | null
          fasting_hours: number | null
          fasting_required: boolean | null
          id: string
          is_active: boolean | null
          is_popular: boolean | null
          name: string
          original_price: number | null
          parameters: Json | null
          preparation_instructions: string | null
          price: number
          report_time_hours: number | null
          sample_type: string | null
        }
        ComputedFields: never
        Insert: {
          category_id?: string | null
          created_at?: string
          description?: string | null
          discount_percent?: number | null
          fasting_hours?: number | null
          fasting_required?: boolean | null
          id?: string
          is_active?: boolean | null
          is_popular?: boolean | null
          name: string
          original_price?: number | null
          parameters?: Json | null
          preparation_instructions?: string | null
          price: number
          report_time_hours?: number | null
          sample_type?: string | null
        }
        Update: {
          category_id?: string | null
          created_at?: string
          description?: string | null
          discount_percent?: number | null
          fasting_hours?: number | null
          fasting_required?: boolean | null
          id?: string
          is_active?: boolean | null
          is_popular?: boolean | null
          name?: string
          original_price?: number | null
          parameters?: Json | null
          preparation_instructions?: string | null
          price?: number
          report_time_hours?: number | null
          sample_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tests_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "test_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      user_prescriptions: {
        Row: {
          analysis_result: Json | null
          created_at: string
          id: string
          image_url: string
          status: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          analysis_result?: Json | null
          created_at?: string
          id?: string
          image_url: string
          status?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          analysis_result?: Json | null
          created_at?: string
          id?: string
          image_url?: string
          status?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      diagnostic_centers_public: {
        Row: {
          address: string | null
          available_tests: Json | null
          city: string | null
          closing_time: string | null
          created_at: string | null
          ecg_available: boolean | null
          ecg_price: number | null
          home_collection_available: boolean | null
          id: string | null
          is_active: boolean | null
          is_verified: boolean | null
          latitude: number | null
          logo_url: string | null
          longitude: number | null
          name: string | null
          opening_time: string | null
          pincode: string | null
          pricing: Json | null
          rating: number | null
          reviews_count: number | null
          service_pincodes: string[] | null
          services: Json | null
          state: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          available_tests?: Json | null
          city?: string | null
          closing_time?: string | null
          created_at?: string | null
          ecg_available?: boolean | null
          ecg_price?: number | null
          home_collection_available?: boolean | null
          id?: string | null
          is_active?: boolean | null
          is_verified?: boolean | null
          latitude?: number | null
          logo_url?: string | null
          longitude?: number | null
          name?: string | null
          opening_time?: string | null
          pincode?: string | null
          pricing?: Json | null
          rating?: number | null
          reviews_count?: number | null
          service_pincodes?: string[] | null
          services?: Json | null
          state?: string | null
          updated_at?: string | null
        }
        Update: {
          address?: string | null
          available_tests?: Json | null
          city?: string | null
          closing_time?: string | null
          created_at?: string | null
          ecg_available?: boolean | null
          ecg_price?: number | null
          home_collection_available?: boolean | null
          id?: string | null
          is_active?: boolean | null
          is_verified?: boolean | null
          latitude?: number | null
          logo_url?: string | null
          longitude?: number | null
          name?: string | null
          opening_time?: string | null
          pincode?: string | null
          pricing?: Json | null
          rating?: number | null
          reviews_count?: number | null
          service_pincodes?: string[] | null
          services?: Json | null
          state?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      phlebotomists_public: {
        Row: {
          experience_years: number | null
          id: string | null
          is_available: boolean | null
          name: string | null
          photo_url: string | null
          rating: number | null
          reviews_count: number | null
        }
        ComputedFields: never
        Insert: {
          experience_years?: number | null
          id?: string | null
          is_available?: boolean | null
          name?: string | null
          photo_url?: string | null
          rating?: number | null
          reviews_count?: number | null
        }
        Update: {
          experience_years?: number | null
          id?: string | null
          is_available?: boolean | null
          name?: string | null
          photo_url?: string | null
          rating?: number | null
          reviews_count?: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      booked_visits_in_slot: {
        Args: {
          _date: string
          _skip_visit?: string
          _slot_key: string
          _vendor_id: string
        }
        Returns: number
      }
      can_access_webrtc_topic: { Args: { _topic: string }; Returns: boolean }
      cancel_order_by_customer: {
        Args: { _order_id: string; _reason: string; _user_id: string }
        Returns: {
          accepted_at: string | null
          address_id: string | null
          call_status: string | null
          call_status_at: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          client_idempotency_key: string | null
          collection_fee: number | null
          consult_rated_at: string | null
          consult_rating: number | null
          consult_review: string | null
          coupon_code: string | null
          created_at: string
          delivery_partner_name: string | null
          delivery_partner_phone: string | null
          discount: number | null
          escalated_at: string | null
          escalation_comment: string | null
          family_member_id: string | null
          id: string
          is_escalated: boolean
          lab_amount: number | null
          lab_name: string | null
          late_until: string | null
          meet_link: string | null
          on_the_way_at: string | null
          order_number: string | null
          partner_assigned_at: string | null
          payment_method: string | null
          payment_status: string | null
          phlebotomist_id: string | null
          platform_fee: number | null
          prescription: Json | null
          repeat_requested_at: string | null
          repeat_sample_count: number
          repeat_sample_reason: string | null
          report_ready_at: string | null
          report_url: string | null
          reschedule_count: number
          rescheduled_at: string | null
          sample_collected_at: string | null
          scheduled_date: string | null
          scheduled_time_slot: string | null
          special_instructions: string | null
          status: string | null
          subtotal: number
          test_name: string | null
          total: number
          updated_at: string
          user_id: string
          vendor_id: string | null
          visit_group_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "orders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      cleanup_orphan_cart_items: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      collection_slot_key: { Args: { _slot: string }; Returns: string }
      create_order_with_slot_capacity: {
        Args: { _order: Json; _slot_capacity: number }
        Returns: {
          accepted_at: string | null
          address_id: string | null
          call_status: string | null
          call_status_at: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          client_idempotency_key: string | null
          collection_fee: number | null
          consult_rated_at: string | null
          consult_rating: number | null
          consult_review: string | null
          coupon_code: string | null
          created_at: string
          delivery_partner_name: string | null
          delivery_partner_phone: string | null
          discount: number | null
          escalated_at: string | null
          escalation_comment: string | null
          family_member_id: string | null
          id: string
          is_escalated: boolean
          lab_amount: number | null
          lab_name: string | null
          late_until: string | null
          meet_link: string | null
          on_the_way_at: string | null
          order_number: string | null
          partner_assigned_at: string | null
          payment_method: string | null
          payment_status: string | null
          phlebotomist_id: string | null
          platform_fee: number | null
          prescription: Json | null
          repeat_requested_at: string | null
          repeat_sample_count: number
          repeat_sample_reason: string | null
          report_ready_at: string | null
          report_url: string | null
          reschedule_count: number
          rescheduled_at: string | null
          sample_collected_at: string | null
          scheduled_date: string | null
          scheduled_time_slot: string | null
          special_instructions: string | null
          status: string | null
          subtotal: number
          test_name: string | null
          total: number
          updated_at: string
          user_id: string
          vendor_id: string | null
          visit_group_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "orders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_visit_orders_with_slot_capacity: {
        Args: { _orders: Json; _slot_capacity: number }
        Returns: {
          accepted_at: string | null
          address_id: string | null
          call_status: string | null
          call_status_at: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          client_idempotency_key: string | null
          collection_fee: number | null
          consult_rated_at: string | null
          consult_rating: number | null
          consult_review: string | null
          coupon_code: string | null
          created_at: string
          delivery_partner_name: string | null
          delivery_partner_phone: string | null
          discount: number | null
          escalated_at: string | null
          escalation_comment: string | null
          family_member_id: string | null
          id: string
          is_escalated: boolean
          lab_amount: number | null
          lab_name: string | null
          late_until: string | null
          meet_link: string | null
          on_the_way_at: string | null
          order_number: string | null
          partner_assigned_at: string | null
          payment_method: string | null
          payment_status: string | null
          phlebotomist_id: string | null
          platform_fee: number | null
          prescription: Json | null
          repeat_requested_at: string | null
          repeat_sample_count: number
          repeat_sample_reason: string | null
          report_ready_at: string | null
          report_url: string | null
          reschedule_count: number
          rescheduled_at: string | null
          sample_collected_at: string | null
          scheduled_date: string | null
          scheduled_time_slot: string | null
          special_instructions: string | null
          status: string | null
          subtotal: number
          test_name: string | null
          total: number
          updated_at: string
          user_id: string
          vendor_id: string | null
          visit_group_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "orders"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      customer_can_change_order: {
        Args: {
          o: Omit<
            Database["public"]["Tables"]["orders"]["Row"],
            Database["public"]["Tables"]["orders"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      doctor_consult_ratings: {
        Args: Record<PropertyKey, never>
        Returns: {
          doctor_id: string
          rating: number
          reviews: number
        }[]
      }
      escalate_no_show: {
        Args: { _comment: string; _order_id: string; _user_id: string }
        Returns: {
          accepted_at: string | null
          address_id: string | null
          call_status: string | null
          call_status_at: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          client_idempotency_key: string | null
          collection_fee: number | null
          consult_rated_at: string | null
          consult_rating: number | null
          consult_review: string | null
          coupon_code: string | null
          created_at: string
          delivery_partner_name: string | null
          delivery_partner_phone: string | null
          discount: number | null
          escalated_at: string | null
          escalation_comment: string | null
          family_member_id: string | null
          id: string
          is_escalated: boolean
          lab_amount: number | null
          lab_name: string | null
          late_until: string | null
          meet_link: string | null
          on_the_way_at: string | null
          order_number: string | null
          partner_assigned_at: string | null
          payment_method: string | null
          payment_status: string | null
          phlebotomist_id: string | null
          platform_fee: number | null
          prescription: Json | null
          repeat_requested_at: string | null
          repeat_sample_count: number
          repeat_sample_reason: string | null
          report_ready_at: string | null
          report_url: string | null
          reschedule_count: number
          rescheduled_at: string | null
          sample_collected_at: string | null
          scheduled_date: string | null
          scheduled_time_slot: string | null
          special_instructions: string | null
          status: string | null
          subtotal: number
          test_name: string | null
          total: number
          updated_at: string
          user_id: string
          vendor_id: string | null
          visit_group_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "orders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      lab_missed_visit_status: {
        Args: { _vendor_ids?: string[] }
        Returns: {
          missed_visits: number
          paused_until: string
          vendor_id: string
        }[]
      }
      lab_missed_visits_counting: { Args: { _vendor: string }; Returns: number }
      mark_collection_late: {
        Args: { _minutes: number; _order_id: string }
        Returns: string
      }
      mark_collector_on_the_way: {
        Args: { _order_id: string }
        Returns: string
      }
      new_collection_code: { Args: Record<PropertyKey, never>; Returns: string }
      order_slot_end: {
        Args: { _date: string; _slot: string }
        Returns: string
      }
      profile_phone: { Args: { raw: string }; Returns: string }
      register_push_device: {
        Args: { _app_version?: string; _platform?: string; _token: string }
        Returns: undefined
      }
      reschedule_order_with_slot_capacity: {
        Args: {
          _order_id: string
          _scheduled_date: string
          _scheduled_time_slot: string
          _slot_capacity: number
          _user_id: string
        }
        Returns: {
          accepted_at: string | null
          address_id: string | null
          call_status: string | null
          call_status_at: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          client_idempotency_key: string | null
          collection_fee: number | null
          consult_rated_at: string | null
          consult_rating: number | null
          consult_review: string | null
          coupon_code: string | null
          created_at: string
          delivery_partner_name: string | null
          delivery_partner_phone: string | null
          discount: number | null
          escalated_at: string | null
          escalation_comment: string | null
          family_member_id: string | null
          id: string
          is_escalated: boolean
          lab_amount: number | null
          lab_name: string | null
          late_until: string | null
          meet_link: string | null
          on_the_way_at: string | null
          order_number: string | null
          partner_assigned_at: string | null
          payment_method: string | null
          payment_status: string | null
          phlebotomist_id: string | null
          platform_fee: number | null
          prescription: Json | null
          repeat_requested_at: string | null
          repeat_sample_count: number
          repeat_sample_reason: string | null
          report_ready_at: string | null
          report_url: string | null
          reschedule_count: number
          rescheduled_at: string | null
          sample_collected_at: string | null
          scheduled_date: string | null
          scheduled_time_slot: string | null
          special_instructions: string | null
          status: string | null
          subtotal: number
          test_name: string | null
          total: number
          updated_at: string
          user_id: string
          vendor_id: string | null
          visit_group_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "orders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      unregister_push_device: { Args: { _token: string }; Returns: undefined }
    }
    Enums: {
      app_role: "admin" | "vendor" | "user"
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
    Enums: {
      app_role: ["admin", "vendor", "user"],
    },
  },
} as const
