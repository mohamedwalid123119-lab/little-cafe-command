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
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          details: Json
          entity_id: string | null
          entity_type: string
          id: string
          summary: string | null
          tenant_id: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          entity_id?: string | null
          entity_type: string
          id?: string
          summary?: string | null
          tenant_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          entity_id?: string | null
          entity_type?: string
          id?: string
          summary?: string | null
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          address: string | null
          created_at: string
          id: string
          is_active: boolean
          is_main: boolean
          name: string
          phone: string | null
          tenant_id: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          is_main?: boolean
          name: string
          phone?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          is_main?: boolean
          name?: string
          phone?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "branches_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      cafe_members: {
        Row: {
          cafe_id: string
          created_at: string
          display_name: string | null
          id: string
          is_active: boolean
          permissions: Json
          role: string
          user_id: string
          username: string | null
        }
        Insert: {
          cafe_id: string
          created_at?: string
          display_name?: string | null
          id?: string
          is_active?: boolean
          permissions?: Json
          role?: string
          user_id: string
          username?: string | null
        }
        Update: {
          cafe_id?: string
          created_at?: string
          display_name?: string | null
          id?: string
          is_active?: boolean
          permissions?: Json
          role?: string
          user_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cafe_members_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
        ]
      }
      cafes: {
        Row: {
          created_at: string
          currency: string
          id: string
          name: string
          owner_id: string
        }
        Insert: {
          created_at?: string
          currency?: string
          id?: string
          name: string
          owner_id: string
        }
        Update: {
          created_at?: string
          currency?: string
          id?: string
          name?: string
          owner_id?: string
        }
        Relationships: []
      }
      cash_sessions: {
        Row: {
          branch_id: string
          closed_at: string | null
          closed_by: string | null
          closing_balance: number | null
          expected_balance: number | null
          id: string
          notes: string | null
          opened_at: string
          opened_by: string
          opening_balance: number
          status: string
          tenant_id: string
        }
        Insert: {
          branch_id: string
          closed_at?: string | null
          closed_by?: string | null
          closing_balance?: number | null
          expected_balance?: number | null
          id?: string
          notes?: string | null
          opened_at?: string
          opened_by?: string
          opening_balance?: number
          status?: string
          tenant_id: string
        }
        Update: {
          branch_id?: string
          closed_at?: string | null
          closed_by?: string | null
          closing_balance?: number | null
          expected_balance?: number | null
          id?: string
          notes?: string | null
          opened_at?: string
          opened_by?: string
          opening_balance?: number
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_sessions_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "cash_sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          created_at: string
          deleted_at: string | null
          id: string
          is_active: boolean
          name: string
          sort_order: number
          tenant_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          name: string
          sort_order?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          name?: string
          sort_order?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          amount: number
          branch_id: string
          category: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          payment_method: string | null
          spent_at: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          amount: number
          branch_id: string
          category: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          payment_method?: string | null
          spent_at?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amount?: number
          branch_id?: string
          category?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          payment_method?: string | null
          spent_at?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "expenses_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredient_cost_history: {
        Row: {
          changed_by: string | null
          created_at: string
          id: string
          ingredient_id: string
          new_cost_per_base_unit: number
          new_purchase_price: number
          new_purchase_quantity: number
          new_purchase_unit: string
          old_cost_per_base_unit: number | null
          old_purchase_price: number | null
          old_purchase_quantity: number | null
          old_purchase_unit: string | null
          tenant_id: string
        }
        Insert: {
          changed_by?: string | null
          created_at?: string
          id?: string
          ingredient_id: string
          new_cost_per_base_unit: number
          new_purchase_price: number
          new_purchase_quantity: number
          new_purchase_unit: string
          old_cost_per_base_unit?: number | null
          old_purchase_price?: number | null
          old_purchase_quantity?: number | null
          old_purchase_unit?: string | null
          tenant_id: string
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          id?: string
          ingredient_id?: string
          new_cost_per_base_unit?: number
          new_purchase_price?: number
          new_purchase_quantity?: number
          new_purchase_unit?: string
          old_cost_per_base_unit?: number | null
          old_purchase_price?: number | null
          old_purchase_quantity?: number | null
          old_purchase_unit?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingredient_cost_history_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ingredient_cost_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredients: {
        Row: {
          base_unit: string
          cost_per_base_unit: number
          created_at: string
          created_by: string | null
          group_name: string | null
          id: string
          is_active: boolean
          kind: Database["public"]["Enums"]["ingredient_kind"]
          name: string
          notes: string | null
          purchase_price: number
          purchase_quantity: number
          purchase_unit: string
          reorder_level: number | null
          sku: string | null
          tenant_id: string
          updated_at: string
        }
        Insert: {
          base_unit?: string
          cost_per_base_unit?: number
          created_at?: string
          created_by?: string | null
          group_name?: string | null
          id?: string
          is_active?: boolean
          kind?: Database["public"]["Enums"]["ingredient_kind"]
          name: string
          notes?: string | null
          purchase_price: number
          purchase_quantity: number
          purchase_unit: string
          reorder_level?: number | null
          sku?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          base_unit?: string
          cost_per_base_unit?: number
          created_at?: string
          created_by?: string | null
          group_name?: string | null
          id?: string
          is_active?: boolean
          kind?: Database["public"]["Enums"]["ingredient_kind"]
          name?: string
          notes?: string | null
          purchase_price?: number
          purchase_quantity?: number
          purchase_unit?: string
          reorder_level?: number | null
          sku?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingredients_base_unit_fkey"
            columns: ["base_unit"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "ingredients_purchase_unit_fkey"
            columns: ["purchase_unit"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "ingredients_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_cost_allocations: {
        Row: {
          branch_id: string
          cost_layer_id: string
          created_at: string
          id: string
          ingredient_id: string
          movement_id: string
          quantity: number
          tenant_id: string
          unit_cost: number
        }
        Insert: {
          branch_id: string
          cost_layer_id: string
          created_at?: string
          id?: string
          ingredient_id: string
          movement_id: string
          quantity: number
          tenant_id: string
          unit_cost: number
        }
        Update: {
          branch_id?: string
          cost_layer_id?: string
          created_at?: string
          id?: string
          ingredient_id?: string
          movement_id?: string
          quantity?: number
          tenant_id?: string
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_cost_allocations_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inventory_cost_allocations_cost_layer_id_fkey"
            columns: ["cost_layer_id"]
            isOneToOne: false
            referencedRelation: "inventory_cost_layers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_cost_allocations_ingredient_id_tenant_id_fkey"
            columns: ["ingredient_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inventory_cost_allocations_movement_id_fkey"
            columns: ["movement_id"]
            isOneToOne: false
            referencedRelation: "inventory_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_cost_allocations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_cost_layers: {
        Row: {
          branch_id: string
          created_at: string
          id: string
          ingredient_id: string
          original_quantity: number
          received_at: string
          remaining_quantity: number
          source_movement_id: string
          tenant_id: string
          unit_cost: number
        }
        Insert: {
          branch_id: string
          created_at?: string
          id?: string
          ingredient_id: string
          original_quantity: number
          received_at: string
          remaining_quantity: number
          source_movement_id: string
          tenant_id: string
          unit_cost: number
        }
        Update: {
          branch_id?: string
          created_at?: string
          id?: string
          ingredient_id?: string
          original_quantity?: number
          received_at?: string
          remaining_quantity?: number
          source_movement_id?: string
          tenant_id?: string
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_cost_layers_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inventory_cost_layers_ingredient_id_tenant_id_fkey"
            columns: ["ingredient_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inventory_cost_layers_source_movement_id_fkey"
            columns: ["source_movement_id"]
            isOneToOne: true
            referencedRelation: "inventory_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_cost_layers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_movements: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          ingredient_id: string
          movement_type: string
          notes: string | null
          quantity: number
          reference_id: string | null
          tenant_id: string
          unit_cost: number
        }
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          ingredient_id: string
          movement_type: string
          notes?: string | null
          quantity: number
          reference_id?: string | null
          tenant_id: string
          unit_cost?: number
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          ingredient_id?: string
          movement_type?: string
          notes?: string | null
          quantity?: number
          reference_id?: string | null
          tenant_id?: string
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inventory_movements_ingredient_id_tenant_id_fkey"
            columns: ["ingredient_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inventory_movements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_categories: {
        Row: {
          cafe_id: string
          created_at: string
          id: string
          name: string
        }
        Insert: {
          cafe_id: string
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          cafe_id?: string
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_expenses: {
        Row: {
          amount: number
          cafe_id: string
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          title: string
        }
        Insert: {
          amount: number
          cafe_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          title: string
        }
        Update: {
          amount?: number
          cafe_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_ingredients: {
        Row: {
          cafe_id: string
          cost_per_unit: number
          created_at: string
          current_stock: number
          id: string
          minimum_stock: number
          name: string
          unit: string
        }
        Insert: {
          cafe_id: string
          cost_per_unit?: number
          created_at?: string
          current_stock?: number
          id?: string
          minimum_stock?: number
          name: string
          unit: string
        }
        Update: {
          cafe_id?: string
          cost_per_unit?: number
          created_at?: string
          current_stock?: number
          id?: string
          minimum_stock?: number
          name?: string
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingredients_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_order_items: {
        Row: {
          id: string
          order_id: string
          product_id: string | null
          product_name: string
          quantity: number
          total_price: number
          unit_price: number
        }
        Insert: {
          id?: string
          order_id: string
          product_id?: string | null
          product_name: string
          quantity: number
          total_price: number
          unit_price: number
        }
        Update: {
          id?: string
          order_id?: string
          product_id?: string | null
          product_name?: string
          quantity?: number
          total_price?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "legacy_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "legacy_products"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_orders: {
        Row: {
          cafe_id: string
          created_at: string
          created_by: string | null
          discount: number
          id: string
          order_number: number
          shift_id: string | null
          status: string
          subtotal: number
          total: number
        }
        Insert: {
          cafe_id: string
          created_at?: string
          created_by?: string | null
          discount?: number
          id?: string
          order_number?: never
          shift_id?: string | null
          status?: string
          subtotal?: number
          total?: number
        }
        Update: {
          cafe_id?: string
          created_at?: string
          created_by?: string | null
          discount?: number
          id?: string
          order_number?: never
          shift_id?: string | null
          status?: string
          subtotal?: number
          total?: number
        }
        Relationships: [
          {
            foreignKeyName: "orders_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_products: {
        Row: {
          cafe_id: string
          category_id: string | null
          created_at: string
          description: string | null
          id: string
          is_available: boolean
          name: string
          selling_price: number
          updated_at: string
        }
        Insert: {
          cafe_id: string
          category_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_available?: boolean
          name: string
          selling_price?: number
          updated_at?: string
        }
        Update: {
          cafe_id?: string
          category_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_available?: boolean
          name?: string
          selling_price?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "legacy_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_recipe_items: {
        Row: {
          id: string
          ingredient_id: string
          quantity: number
          recipe_id: string
        }
        Insert: {
          id?: string
          ingredient_id: string
          quantity: number
          recipe_id: string
        }
        Update: {
          id?: string
          ingredient_id?: string
          quantity?: number
          recipe_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recipe_items_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "legacy_ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipe_items_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "legacy_recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_recipes: {
        Row: {
          cafe_id: string
          created_at: string
          id: string
          name: string
          product_id: string
        }
        Insert: {
          cafe_id: string
          created_at?: string
          id?: string
          name: string
          product_id: string
        }
        Update: {
          cafe_id?: string
          created_at?: string
          id?: string
          name?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recipes_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipes_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: true
            referencedRelation: "legacy_products"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_stock_movements: {
        Row: {
          cafe_id: string
          created_at: string
          id: string
          ingredient_id: string
          movement_type: string
          notes: string | null
          quantity: number
        }
        Insert: {
          cafe_id: string
          created_at?: string
          id?: string
          ingredient_id: string
          movement_type: string
          notes?: string | null
          quantity: number
        }
        Update: {
          cafe_id?: string
          created_at?: string
          id?: string
          ingredient_id?: string
          movement_type?: string
          notes?: string | null
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "legacy_ingredients"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_subscriptions: {
        Row: {
          cafe_id: string
          ends_at: string | null
          id: string
          plan: string
          starts_at: string | null
          status: string
        }
        Insert: {
          cafe_id: string
          ends_at?: string | null
          id?: string
          plan?: string
          starts_at?: string | null
          status?: string
        }
        Update: {
          cafe_id?: string
          ends_at?: string | null
          id?: string
          plan?: string
          starts_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: true
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_suppliers: {
        Row: {
          cafe_id: string
          created_at: string
          id: string
          name: string
          notes: string | null
          phone: string | null
        }
        Insert: {
          cafe_id: string
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          phone?: string | null
        }
        Update: {
          cafe_id?: string
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          phone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "suppliers_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
        ]
      }
      memberships: {
        Row: {
          branch_id: string | null
          created_at: string
          deleted_at: string | null
          id: string
          invited_by: string | null
          is_active: boolean
          modules: string[] | null
          role: Database["public"]["Enums"]["tenant_role"]
          tenant_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          branch_id?: string | null
          created_at?: string
          deleted_at?: string | null
          id?: string
          invited_by?: string | null
          is_active?: boolean
          modules?: string[] | null
          role: Database["public"]["Enums"]["tenant_role"]
          tenant_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          deleted_at?: string | null
          id?: string
          invited_by?: string | null
          is_active?: boolean
          modules?: string[] | null
          role?: Database["public"]["Enums"]["tenant_role"]
          tenant_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "memberships_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      modifiers: {
        Row: {
          created_at: string
          id: string
          ingredient_id: string | null
          is_active: boolean
          name: string
          price_delta: number
          quantity: number | null
          tenant_id: string
          unit: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          ingredient_id?: string | null
          is_active?: boolean
          name: string
          price_delta?: number
          quantity?: number | null
          tenant_id: string
          unit?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          ingredient_id?: string | null
          is_active?: boolean
          name?: string
          price_delta?: number
          quantity?: number | null
          tenant_id?: string
          unit?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "modifiers_ingredient_id_tenant_id_fkey"
            columns: ["ingredient_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "modifiers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "modifiers_unit_fkey"
            columns: ["unit"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["code"]
          },
        ]
      }
      order_items: {
        Row: {
          created_at: string
          id: string
          line_total: number | null
          notes: string | null
          order_id: string
          product_id: string | null
          product_name: string
          quantity: number
          tenant_id: string
          unit_cost: number | null
          unit_price: number
          variant_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          line_total?: number | null
          notes?: string | null
          order_id: string
          product_id?: string | null
          product_name: string
          quantity: number
          tenant_id: string
          unit_cost?: number | null
          unit_price: number
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          line_total?: number | null
          notes?: string | null
          order_id?: string
          product_id?: string | null
          product_name?: string
          quantity?: number
          tenant_id?: string
          unit_cost?: number | null
          unit_price?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_tenant_id_fkey"
            columns: ["order_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "order_items_product_id_tenant_id_fkey"
            columns: ["product_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "order_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_variant_id_tenant_id_fkey"
            columns: ["variant_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "order_items_variant_id_tenant_id_fkey"
            columns: ["variant_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "v_variant_costing"
            referencedColumns: ["variant_id", "tenant_id"]
          },
        ]
      }
      orders: {
        Row: {
          branch_id: string
          cash_session_id: string | null
          created_at: string
          created_by: string | null
          discount: number
          id: string
          notes: string | null
          order_number: number
          order_type: string
          payment_method: string | null
          service: number
          status: string
          subtotal: number
          tax: number
          tenant_id: string
          total: number
          updated_at: string
        }
        Insert: {
          branch_id: string
          cash_session_id?: string | null
          created_at?: string
          created_by?: string | null
          discount?: number
          id?: string
          notes?: string | null
          order_number?: never
          order_type?: string
          payment_method?: string | null
          service?: number
          status?: string
          subtotal?: number
          tax?: number
          tenant_id: string
          total?: number
          updated_at?: string
        }
        Update: {
          branch_id?: string
          cash_session_id?: string | null
          created_at?: string
          created_by?: string | null
          discount?: number
          id?: string
          notes?: string | null
          order_number?: never
          order_type?: string
          payment_method?: string | null
          service?: number
          status?: string
          subtotal?: number
          tax?: number
          tenant_id?: string
          total?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "orders_cash_session_id_branch_id_tenant_id_fkey"
            columns: ["cash_session_id", "branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["id", "branch_id", "tenant_id"]
          },
          {
            foreignKeyName: "orders_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          cafe_id: string
          created_at: string
          id: string
          method: string
          order_id: string
        }
        Insert: {
          amount: number
          cafe_id: string
          created_at?: string
          id?: string
          method: string
          order_id: string
        }
        Update: {
          amount?: number
          cafe_id?: string
          created_at?: string
          id?: string
          method?: string
          order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "legacy_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_billing_records: {
        Row: {
          amount_egp: number
          created_at: string
          created_by: string | null
          description: string | null
          discount_amount_egp: number
          due_at: string | null
          id: string
          invoice_number: string
          paid_at: string | null
          payment_method: string | null
          period_end: string | null
          period_start: string | null
          promotion_id: string | null
          reference: string | null
          status: string
          subscription_id: string | null
          subtotal_egp: number
          tenant_id: string
          updated_at: string
        }
        Insert: {
          amount_egp: number
          created_at?: string
          created_by?: string | null
          description?: string | null
          discount_amount_egp?: number
          due_at?: string | null
          id?: string
          invoice_number: string
          paid_at?: string | null
          payment_method?: string | null
          period_end?: string | null
          period_start?: string | null
          promotion_id?: string | null
          reference?: string | null
          status?: string
          subscription_id?: string | null
          subtotal_egp?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amount_egp?: number
          created_at?: string
          created_by?: string | null
          description?: string | null
          discount_amount_egp?: number
          due_at?: string | null
          id?: string
          invoice_number?: string
          paid_at?: string | null
          payment_method?: string | null
          period_end?: string | null
          period_start?: string | null
          promotion_id?: string | null
          reference?: string | null
          status?: string
          subscription_id?: string | null
          subtotal_egp?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_billing_records_promotion_id_fkey"
            columns: ["promotion_id"]
            isOneToOne: false
            referencedRelation: "platform_promotions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_billing_records_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_billing_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_expenses: {
        Row: {
          amount_egp: number
          category: string
          created_at: string
          created_by: string | null
          description: string
          expense_date: string
          id: string
          is_recurring: boolean
          payment_method: string | null
          reference: string | null
          updated_at: string
          vendor: string | null
        }
        Insert: {
          amount_egp: number
          category: string
          created_at?: string
          created_by?: string | null
          description: string
          expense_date?: string
          id?: string
          is_recurring?: boolean
          payment_method?: string | null
          reference?: string | null
          updated_at?: string
          vendor?: string | null
        }
        Update: {
          amount_egp?: number
          category?: string
          created_at?: string
          created_by?: string | null
          description?: string
          expense_date?: string
          id?: string
          is_recurring?: boolean
          payment_method?: string | null
          reference?: string | null
          updated_at?: string
          vendor?: string | null
        }
        Relationships: []
      }
      platform_feature_catalog: {
        Row: {
          category: string
          created_at: string
          description: string | null
          feature_key: string
          id: string
          is_active: boolean
          label_ar: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          category?: string
          created_at?: string
          description?: string | null
          feature_key: string
          id?: string
          is_active?: boolean
          label_ar: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          description?: string | null
          feature_key?: string
          id?: string
          is_active?: boolean
          label_ar?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      platform_promotions: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          description: string | null
          discount_type: string
          discount_value: number
          ends_at: string | null
          id: string
          is_active: boolean
          max_redemptions: number | null
          name: string
          plan_id: string | null
          redemption_count: number
          starts_at: string | null
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          discount_type: string
          discount_value: number
          ends_at?: string | null
          id?: string
          is_active?: boolean
          max_redemptions?: number | null
          name: string
          plan_id?: string | null
          redemption_count?: number
          starts_at?: string | null
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          discount_type?: string
          discount_value?: number
          ends_at?: string | null
          id?: string
          is_active?: boolean
          max_redemptions?: number | null
          name?: string
          plan_id?: string | null
          redemption_count?: number
          starts_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_promotions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_support_sessions: {
        Row: {
          access_mode: string
          actor_id: string
          created_at: string
          ended_at: string | null
          ended_reason: string | null
          expires_at: string
          id: string
          reason: string
          tenant_id: string
        }
        Insert: {
          access_mode?: string
          actor_id: string
          created_at?: string
          ended_at?: string | null
          ended_reason?: string | null
          expires_at: string
          id?: string
          reason: string
          tenant_id: string
        }
        Update: {
          access_mode?: string
          actor_id?: string
          created_at?: string
          ended_at?: string | null
          ended_reason?: string | null
          expires_at?: string
          id?: string
          reason?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_support_sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      product_modifiers: {
        Row: {
          modifier_id: string
          product_id: string
          tenant_id: string
        }
        Insert: {
          modifier_id: string
          product_id: string
          tenant_id: string
        }
        Update: {
          modifier_id?: string
          product_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_modifiers_modifier_id_tenant_id_fkey"
            columns: ["modifier_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "modifiers"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "product_modifiers_modifier_id_tenant_id_fkey"
            columns: ["modifier_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "v_modifier_costing"
            referencedColumns: ["modifier_id", "tenant_id"]
          },
          {
            foreignKeyName: "product_modifiers_product_id_tenant_id_fkey"
            columns: ["product_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "product_modifiers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variants: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          is_default: boolean
          name: string
          product_id: string
          recipe_id: string | null
          selling_price: number
          sort_order: number
          temperature: Database["public"]["Enums"]["drink_temperature"]
          tenant_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          name: string
          product_id: string
          recipe_id?: string | null
          selling_price: number
          sort_order?: number
          temperature?: Database["public"]["Enums"]["drink_temperature"]
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          name?: string
          product_id?: string
          recipe_id?: string | null
          selling_price?: number
          sort_order?: number
          temperature?: Database["public"]["Enums"]["drink_temperature"]
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_tenant_id_fkey"
            columns: ["product_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "product_variants_recipe_id_tenant_id_fkey"
            columns: ["recipe_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "product_variants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          category_id: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          description: string | null
          id: string
          image_path: string | null
          is_active: boolean
          name: string
          sort_order: number
          tenant_id: string
          updated_at: string
        }
        Insert: {
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          id?: string
          image_path?: string | null
          is_active?: boolean
          name: string
          sort_order?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          image_path?: string | null
          is_active?: boolean
          name?: string
          sort_order?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_tenant_id_fkey"
            columns: ["category_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "products_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string | null
          id: string
          phone: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          full_name?: string | null
          id: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          full_name?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      purchase_items: {
        Row: {
          created_at: string
          id: string
          ingredient_id: string
          line_total: number | null
          purchase_id: string
          purchase_total: number
          quantity: number
          tenant_id: string
          unit_cost: number
        }
        Insert: {
          created_at?: string
          id?: string
          ingredient_id: string
          line_total?: number | null
          purchase_id: string
          purchase_total?: number
          quantity: number
          tenant_id: string
          unit_cost: number
        }
        Update: {
          created_at?: string
          id?: string
          ingredient_id?: string
          line_total?: number | null
          purchase_id?: string
          purchase_total?: number
          quantity?: number
          tenant_id?: string
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_items_ingredient_id_tenant_id_fkey"
            columns: ["ingredient_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "purchase_items_purchase_id_tenant_id_fkey"
            columns: ["purchase_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "purchase_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      purchases: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          received_at: string | null
          reference_number: string | null
          status: string
          supplier_id: string | null
          tenant_id: string
          total_amount: number
          updated_at: string
        }
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          received_at?: string | null
          reference_number?: string | null
          status?: string
          supplier_id?: string | null
          tenant_id: string
          total_amount?: number
          updated_at?: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          received_at?: string | null
          reference_number?: string | null
          status?: string
          supplier_id?: string | null
          tenant_id?: string
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchases_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "purchases_supplier_id_tenant_id_fkey"
            columns: ["supplier_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "purchases_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      recipe_cost_snapshots: {
        Row: {
          cost_per_portion: number
          created_at: string
          id: string
          ingredient_cost: number
          packaging_cost: number
          reason: string | null
          recipe_id: string
          tenant_id: string
          total_cost: number
          waste_cost: number
        }
        Insert: {
          cost_per_portion: number
          created_at?: string
          id?: string
          ingredient_cost: number
          packaging_cost: number
          reason?: string | null
          recipe_id: string
          tenant_id: string
          total_cost: number
          waste_cost: number
        }
        Update: {
          cost_per_portion?: number
          created_at?: string
          id?: string
          ingredient_cost?: number
          packaging_cost?: number
          reason?: string | null
          recipe_id?: string
          tenant_id?: string
          total_cost?: number
          waste_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "recipe_cost_snapshots_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipe_cost_snapshots_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "v_variant_costing"
            referencedColumns: ["recipe_id"]
          },
          {
            foreignKeyName: "recipe_cost_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      recipe_items: {
        Row: {
          created_at: string
          id: string
          ingredient_id: string | null
          is_optional: boolean
          line_cost: number
          notes: string | null
          quantity: number
          recipe_id: string
          sort_order: number
          sub_recipe_id: string | null
          tenant_id: string
          unit: string
        }
        Insert: {
          created_at?: string
          id?: string
          ingredient_id?: string | null
          is_optional?: boolean
          line_cost?: number
          notes?: string | null
          quantity: number
          recipe_id: string
          sort_order?: number
          sub_recipe_id?: string | null
          tenant_id: string
          unit: string
        }
        Update: {
          created_at?: string
          id?: string
          ingredient_id?: string | null
          is_optional?: boolean
          line_cost?: number
          notes?: string | null
          quantity?: number
          recipe_id?: string
          sort_order?: number
          sub_recipe_id?: string | null
          tenant_id?: string
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "recipe_items_ingredient_id_tenant_id_fkey"
            columns: ["ingredient_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "recipe_items_recipe_id_tenant_id_fkey"
            columns: ["recipe_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "recipe_items_sub_recipe_id_tenant_id_fkey"
            columns: ["sub_recipe_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "recipe_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipe_items_unit_fkey"
            columns: ["unit"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["code"]
          },
        ]
      }
      recipes: {
        Row: {
          cost_per_portion: number
          cost_per_unit: number
          cost_updated_at: string | null
          created_at: string
          created_by: string | null
          id: string
          ingredient_cost: number
          instructions: string | null
          is_active: boolean
          kind: Database["public"]["Enums"]["recipe_kind"]
          name: string
          optional_cost: number
          packaging_cost: number
          tenant_id: string
          total_cost: number
          updated_at: string
          waste_cost: number
          waste_percent: number
          yield_quantity: number
          yield_unit: string
        }
        Insert: {
          cost_per_portion?: number
          cost_per_unit?: number
          cost_updated_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          ingredient_cost?: number
          instructions?: string | null
          is_active?: boolean
          kind?: Database["public"]["Enums"]["recipe_kind"]
          name: string
          optional_cost?: number
          packaging_cost?: number
          tenant_id: string
          total_cost?: number
          updated_at?: string
          waste_cost?: number
          waste_percent?: number
          yield_quantity?: number
          yield_unit?: string
        }
        Update: {
          cost_per_portion?: number
          cost_per_unit?: number
          cost_updated_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          ingredient_cost?: number
          instructions?: string | null
          is_active?: boolean
          kind?: Database["public"]["Enums"]["recipe_kind"]
          name?: string
          optional_cost?: number
          packaging_cost?: number
          tenant_id?: string
          total_cost?: number
          updated_at?: string
          waste_cost?: number
          waste_percent?: number
          yield_quantity?: number
          yield_unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "recipes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipes_yield_unit_fkey"
            columns: ["yield_unit"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["code"]
          },
        ]
      }
      shifts: {
        Row: {
          cafe_id: string
          closed_at: string | null
          closed_by: string | null
          closing_cash: number | null
          id: string
          opened_at: string
          opened_by: string | null
          opening_cash: number
        }
        Insert: {
          cafe_id: string
          closed_at?: string | null
          closed_by?: string | null
          closing_cash?: number | null
          id?: string
          opened_at?: string
          opened_by?: string | null
          opening_cash?: number
        }
        Update: {
          cafe_id?: string
          closed_at?: string | null
          closed_by?: string | null
          closing_cash?: number | null
          id?: string
          opened_at?: string
          opened_by?: string | null
          opening_cash?: number
        }
        Relationships: [
          {
            foreignKeyName: "shifts_cafe_id_fkey"
            columns: ["cafe_id"]
            isOneToOne: false
            referencedRelation: "cafes"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_history: {
        Row: {
          created_at: string
          created_by: string | null
          event: string
          from_status: Database["public"]["Enums"]["subscription_status"] | null
          id: string
          note: string | null
          plan_id: string | null
          subscription_id: string | null
          tenant_id: string
          to_status: Database["public"]["Enums"]["subscription_status"] | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          event: string
          from_status?:
            | Database["public"]["Enums"]["subscription_status"]
            | null
          id?: string
          note?: string | null
          plan_id?: string | null
          subscription_id?: string | null
          tenant_id: string
          to_status?: Database["public"]["Enums"]["subscription_status"] | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          event?: string
          from_status?:
            | Database["public"]["Enums"]["subscription_status"]
            | null
          id?: string
          note?: string | null
          plan_id?: string | null
          subscription_id?: string | null
          tenant_id?: string
          to_status?: Database["public"]["Enums"]["subscription_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "subscription_history_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_history_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_plans: {
        Row: {
          billing_period_days: number
          code: string
          created_at: string
          description: string | null
          features: Json
          grace_period_days: number
          id: string
          is_active: boolean
          is_public: boolean
          max_branches: number | null
          max_orders_per_month: number | null
          max_products: number | null
          max_users: number | null
          name_ar: string
          price_egp: number
          price_monthly_egp: number
          sort_order: number
          trial_days: number
          updated_at: string
        }
        Insert: {
          billing_period_days?: number
          code: string
          created_at?: string
          description?: string | null
          features?: Json
          grace_period_days?: number
          id?: string
          is_active?: boolean
          is_public?: boolean
          max_branches?: number | null
          max_orders_per_month?: number | null
          max_products?: number | null
          max_users?: number | null
          name_ar: string
          price_egp?: number
          price_monthly_egp?: number
          sort_order?: number
          trial_days?: number
          updated_at?: string
        }
        Update: {
          billing_period_days?: number
          code?: string
          created_at?: string
          description?: string | null
          features?: Json
          grace_period_days?: number
          id?: string
          is_active?: boolean
          is_public?: boolean
          max_branches?: number | null
          max_orders_per_month?: number | null
          max_products?: number | null
          max_users?: number | null
          name_ar?: string
          price_egp?: number
          price_monthly_egp?: number
          sort_order?: number
          trial_days?: number
          updated_at?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          billing_period_days: number
          cancelled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          custom_price_egp: number | null
          grace_period_ends_at: string | null
          id: string
          pause_reason: string | null
          paused_at: string | null
          plan_id: string
          plan_snapshot: Json
          status: Database["public"]["Enums"]["subscription_status"]
          tenant_id: string
          trial_ends_at: string | null
          updated_at: string
        }
        Insert: {
          billing_period_days?: number
          cancelled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          custom_price_egp?: number | null
          grace_period_ends_at?: string | null
          id?: string
          pause_reason?: string | null
          paused_at?: string | null
          plan_id: string
          plan_snapshot?: Json
          status?: Database["public"]["Enums"]["subscription_status"]
          tenant_id: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Update: {
          billing_period_days?: number
          cancelled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          custom_price_egp?: number | null
          grace_period_ends_at?: string | null
          id?: string
          pause_reason?: string | null
          paused_at?: string | null
          plan_id?: string
          plan_snapshot?: Json
          status?: Database["public"]["Enums"]["subscription_status"]
          tenant_id?: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          address: string | null
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          name: string
          notes: string | null
          phone: string | null
          tenant_id: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          phone?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          phone?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "suppliers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants: {
        Row: {
          admin_suspended_at: string | null
          admin_suspended_by: string | null
          admin_suspension_reason: string | null
          city: string | null
          created_at: string
          created_by: string
          currency: string
          id: string
          is_demo: boolean
          locale: string
          name: string
          phone: string | null
          prices_include_vat: boolean
          service_percent: number
          status: Database["public"]["Enums"]["tenant_status"]
          target_food_cost_percent: number
          timezone: string
          updated_at: string
          vat_percent: number
        }
        Insert: {
          admin_suspended_at?: string | null
          admin_suspended_by?: string | null
          admin_suspension_reason?: string | null
          city?: string | null
          created_at?: string
          created_by: string
          currency?: string
          id?: string
          is_demo?: boolean
          locale?: string
          name: string
          phone?: string | null
          prices_include_vat?: boolean
          service_percent?: number
          status?: Database["public"]["Enums"]["tenant_status"]
          target_food_cost_percent?: number
          timezone?: string
          updated_at?: string
          vat_percent?: number
        }
        Update: {
          admin_suspended_at?: string | null
          admin_suspended_by?: string | null
          admin_suspension_reason?: string | null
          city?: string | null
          created_at?: string
          created_by?: string
          currency?: string
          id?: string
          is_demo?: boolean
          locale?: string
          name?: string
          phone?: string | null
          prices_include_vat?: boolean
          service_percent?: number
          status?: Database["public"]["Enums"]["tenant_status"]
          target_food_cost_percent?: number
          timezone?: string
          updated_at?: string
          vat_percent?: number
        }
        Relationships: []
      }
      units: {
        Row: {
          code: string
          dimension: Database["public"]["Enums"]["unit_dimension"]
          factor_to_base: number
          name_ar: string
          sort_order: number
        }
        Insert: {
          code: string
          dimension: Database["public"]["Enums"]["unit_dimension"]
          factor_to_base: number
          name_ar: string
          sort_order?: number
        }
        Update: {
          code?: string
          dimension?: Database["public"]["Enums"]["unit_dimension"]
          factor_to_base?: number
          name_ar?: string
          sort_order?: number
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      v_ingredient_stock: {
        Row: {
          branch_id: string | null
          ingredient_id: string | null
          last_movement_at: string | null
          quantity: number | null
          tenant_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_branch_id_tenant_id_fkey"
            columns: ["branch_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inventory_movements_ingredient_id_tenant_id_fkey"
            columns: ["ingredient_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inventory_movements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      v_modifier_costing: {
        Row: {
          cost: number | null
          ingredient_id: string | null
          ingredient_name: string | null
          is_active: boolean | null
          modifier_id: string | null
          name: string | null
          price_delta: number | null
          quantity: number | null
          tenant_id: string | null
          unit: string | null
        }
        Relationships: [
          {
            foreignKeyName: "modifiers_ingredient_id_tenant_id_fkey"
            columns: ["ingredient_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "modifiers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "modifiers_unit_fkey"
            columns: ["unit"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["code"]
          },
        ]
      }
      v_variant_costing: {
        Row: {
          category_id: string | null
          category_name: string | null
          cost_updated_at: string | null
          image_path: string | null
          ingredient_cost: number | null
          is_active: boolean | null
          net_price: number | null
          packaging_cost: number | null
          previous_cost_at: string | null
          previous_total_cost: number | null
          product_active: boolean | null
          product_id: string | null
          product_name: string | null
          recipe_id: string | null
          recipe_name: string | null
          selling_price: number | null
          target_food_cost_percent: number | null
          temperature: Database["public"]["Enums"]["drink_temperature"] | null
          tenant_id: string | null
          total_cost: number | null
          variant_id: string | null
          variant_name: string | null
          waste_cost: number | null
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_tenant_id_fkey"
            columns: ["product_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "product_variants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      base_unit_for: {
        Args: { _dim: Database["public"]["Enums"]["unit_dimension"] }
        Returns: string
      }
      can_write: {
        Args: { _module: string; _tenant: string }
        Returns: boolean
      }
      create_cafe: {
        Args: {
          _address?: string
          _currency?: string
          _name: string
          _phone?: string
        }
        Returns: string
      }
      create_sale: {
        Args: {
          _branch: string
          _discount?: number
          _items: Json
          _notes?: string
          _order_type?: string
          _payment_method?: string
          _tenant: string
        }
        Returns: string
      }
      create_tenant: {
        Args: {
          _branch_name?: string
          _city?: string
          _is_demo?: boolean
          _name: string
          _phone?: string
        }
        Returns: string
      }
      dashboard_overview: {
        Args: {
          _branch?: string
          _from?: string
          _tenant: string
          _to?: string
        }
        Returns: Json
      }
      detailed_profit_report: {
        Args: {
          _branch: string
          _cash_session?: string
          _from: string
          _tenant: string
          _to: string
        }
        Returns: Json
      }
      duplicate_recipe: {
        Args: { _name: string; _source: string }
        Returns: string
      }
      get_my_tenant_access_state: { Args: { _tenant: string }; Returns: Json }
      has_module: {
        Args: { _module: string; _tenant: string }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_cafe_member: { Args: { target_cafe: string }; Returns: boolean }
      is_tenant_member: { Args: { _tenant: string }; Returns: boolean }
      is_tenant_owner: { Args: { _tenant: string }; Returns: boolean }
      period_kpis: {
        Args: { _branch: string; _from: string; _tenant: string; _to: string }
        Returns: Json
      }
      platform_admin_end_support_session: {
        Args: { _reason: string; _session_id: string }
        Returns: undefined
      }
      platform_admin_financial_summary: {
        Args: { _from?: string; _to?: string }
        Returns: Json
      }
      platform_admin_has_support_session: {
        Args: { _tenant: string }
        Returns: boolean
      }
      platform_admin_list_tenant_members: {
        Args: { _tenant_id: string }
        Returns: {
          branch_id: string | null
          branch_name: string | null
          created_at: string
          display_name: string | null
          email: string | null
          phone: string | null
          is_active: boolean
          last_sign_in_at: string | null
          membership_id: string
          modules: string[]
          role: Database["public"]["Enums"]["tenant_role"]
          user_id: string
        }[]
      }
      platform_admin_list_audit_events: {
        Args: { _page?: number; _page_size?: number; _search?: string | null; _tenant_id?: string | null }
        Returns: Json
      }
      platform_admin_list_subscriptions: {
        Args: { _page?: number; _page_size?: number; _search?: string | null; _status?: string }
        Returns: Json
      }
      platform_admin_list_tenants: {
        Args: {
          _page?: number
          _page_size?: number
          _search?: string
          _status?: string
        }
        Returns: Json
      }
      owner_mark_member_deleted: {
        Args: { _tenant: string; _membership: string; _reason: string }
        Returns: undefined
      }
      owner_update_employee_access: {
        Args: {
          _tenant: string
          _membership: string
          _role: string
          _branch: string
          _modules: string[]
          _is_active: boolean
          _reason: string
        }
        Returns: Json
      }
      platform_admin_create_subscription: {
        Args: {
          _tenant_id: string
          _plan_id: string
          _period_start: string
          _period_end: string
          _billing_period_days?: number
          _custom_price_egp?: number
          _amount_paid_egp?: number
          _paid_at?: string
          _payment_method?: string
          _reference?: string
          _reason?: string
        }
        Returns: string
      }
      platform_admin_manage_subscription: {
        Args: {
          _billing_period_days: number
          _custom_price_egp: number
          _period_end: string
          _period_start: string
          _plan_id: string
          _reason: string
          _subscription_status: Database["public"]["Enums"]["subscription_status"]
          _tenant_id: string
          _tenant_status: Database["public"]["Enums"]["tenant_status"]
          _trial_ends_at: string
        }
        Returns: string
      }
      platform_admin_overview_summary: { Args: never; Returns: Json }
      platform_admin_record_billing: {
        Args: {
          _amount_egp: number
          _description: string
          _due_at: string
          _payment_method: string
          _period_end: string
          _period_start: string
          _promotion_code?: string
          _record_id: string
          _reference: string
          _status: string
          _subscription_id: string
          _tenant_id: string
        }
        Returns: string
      }
      platform_admin_refresh_subscription_snapshot: {
        Args: { _reason: string; _tenant_id: string }
        Returns: string
      }
      platform_admin_sales_analytics: {
        Args: { _from: string; _to: string }
        Returns: Json
      }
      platform_admin_start_support_session: {
        Args: { _duration_minutes: number; _reason: string; _tenant_id: string }
        Returns: string
      }
      platform_admin_update_tenant_profile: {
        Args: {
          _tenant_id: string
          _name: string
          _phone: string | null
          _city: string | null
          _currency: string
          _locale: string
          _timezone: string
          _target_food_cost_percent: number
          _vat_percent: number
          _prices_include_vat: boolean
          _reason: string
        }
        Returns: string
      }
      platform_admin_update_tenant_member: {
        Args: {
          _branch_id: string
          _is_active: boolean
          _membership_id: string
          _modules: string[]
          _reason: string
          _role: Database["public"]["Enums"]["tenant_role"]
        }
        Returns: string
      }
      platform_admin_upsert_expense: {
        Args: {
          _amount_egp: number
          _category: string
          _description: string
          _expense_date: string
          _expense_id: string
          _is_recurring: boolean
          _payment_method: string
          _reference: string
          _vendor: string
        }
        Returns: string
      }
      platform_admin_upsert_feature: {
        Args: {
          _category: string
          _description: string
          _feature_id: string
          _feature_key: string
          _is_active: boolean
          _label_ar: string
          _sort_order: number
        }
        Returns: string
      }
      platform_admin_upsert_plan: {
        Args: {
          _billing_period_days: number
          _code: string
          _description: string
          _features: Json
          _grace_period_days: number
          _is_active: boolean
          _is_public: boolean
          _max_branches: number
          _max_orders_per_month: number
          _max_products: number
          _max_users: number
          _name_ar: string
          _plan_id: string
          _price_egp: number
          _sort_order: number
          _trial_days: number
        }
        Returns: string
      }
      platform_admin_upsert_promotion: {
        Args: {
          _code: string
          _description: string
          _discount_type: string
          _discount_value: number
          _ends_at: string
          _is_active: boolean
          _max_redemptions: number
          _name: string
          _plan_id: string
          _promotion_id: string
          _starts_at: string
        }
        Returns: string
      }
      recalc_recipe: {
        Args: { _reason?: string; _recipe: string }
        Returns: undefined
      }
      recalc_tenant_recipes: { Args: { _tenant: string }; Returns: number }
      recipe_consumption: {
        Args: { _portions: number; _recipe: string }
        Returns: {
          ingredient_id: string
          quantity: number
        }[]
      }
      role_default_modules: {
        Args: { _role: Database["public"]["Enums"]["tenant_role"] }
        Returns: string[]
      }
      seed_demo_data: { Args: { _tenant: string }; Returns: undefined }
      shares_tenant_with: { Args: { _other: string }; Returns: boolean }
      tenant_is_writable: { Args: { _tenant: string }; Returns: boolean }
      unit_dim: {
        Args: { _code: string }
        Returns: Database["public"]["Enums"]["unit_dimension"]
      }
      void_order: {
        Args: { _order: string; _reason: string }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "platform_admin" | "platform_support"
      drink_temperature: "none" | "hot" | "iced"
      ingredient_kind: "raw" | "packaging"
      recipe_kind: "menu_item" | "sub_recipe"
      subscription_status:
        | "trialing"
        | "active"
        | "past_due"
        | "suspended"
        | "cancelled"
        | "expired"
        | "paused"
      tenant_role:
        | "owner"
        | "manager"
        | "cashier"
        | "barista"
        | "captain"
        | "inventory_manager"
      tenant_status: "trial" | "active" | "suspended" | "cancelled"
      unit_dimension: "mass" | "volume" | "count"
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
      app_role: ["platform_admin", "platform_support"],
      drink_temperature: ["none", "hot", "iced"],
      ingredient_kind: ["raw", "packaging"],
      recipe_kind: ["menu_item", "sub_recipe"],
      subscription_status: [
        "trialing",
        "active",
        "past_due",
        "suspended",
        "cancelled",
        "expired",
        "paused",
      ],
      tenant_role: [
        "owner",
        "manager",
        "cashier",
        "barista",
        "inventory_manager",
      ],
      tenant_status: ["trial", "active", "suspended", "cancelled"],
      unit_dimension: ["mass", "volume", "count"],
    },
  },
} as const
