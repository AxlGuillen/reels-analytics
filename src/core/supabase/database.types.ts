// Generado por Supabase (proyecto Axl-Projects). Regenerar tras cada migración:
//   bunx supabase gen types typescript --project-id impscwgourdxhdejwkhe > src/core/supabase/database.types.ts
//
// OJO: `Axl-Projects` es un proyecto paraguas y el generador emite TODAS sus tablas.
// Este archivo conserva solo las del prefijo `ra_` (las de esta app): el repo es
// público y no queremos publicar el esquema de los otros proyectos. Tras regenerar,
// recorta lo que no sea `ra_*`.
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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      ra_account_snapshots: {
        Row: {
          account_id: string
          captured_at: string
          followers: number | null
          following: number | null
          id: number
          total_likes: number | null
          total_views: number | null
          video_count: number | null
        }
        Insert: {
          account_id: string
          captured_at?: string
          followers?: number | null
          following?: number | null
          id?: never
          total_likes?: number | null
          total_views?: number | null
          video_count?: number | null
        }
        Update: {
          account_id?: string
          captured_at?: string
          followers?: number | null
          following?: number | null
          id?: never
          total_likes?: number | null
          total_views?: number | null
          video_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "ra_account_snapshots_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ra_social_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      ra_connections: {
        Row: {
          access_token: string
          account_id: string
          created_at: string
          expires_at: string | null
          id: string
          refresh_expires_at: string | null
          refresh_token: string | null
          scope: string | null
          updated_at: string
        }
        Insert: {
          access_token: string
          account_id: string
          created_at?: string
          expires_at?: string | null
          id?: string
          refresh_expires_at?: string | null
          refresh_token?: string | null
          scope?: string | null
          updated_at?: string
        }
        Update: {
          access_token?: string
          account_id?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          refresh_expires_at?: string | null
          refresh_token?: string | null
          scope?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ra_connections_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "ra_social_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      ra_oauth_clients: {
        Row: {
          client_id: string
          client_name: string | null
          created_at: string
          redirect_uris: string[]
        }
        Insert: {
          client_id: string
          client_name?: string | null
          created_at?: string
          redirect_uris: string[]
        }
        Update: {
          client_id?: string
          client_name?: string | null
          created_at?: string
          redirect_uris?: string[]
        }
        Relationships: []
      }
      ra_oauth_codes: {
        Row: {
          client_id: string
          code_challenge: string
          code_hash: string
          consumed_at: string | null
          created_at: string
          expires_at: string
          redirect_uri: string
          resource: string
          scope: string
          user_id: string
        }
        Insert: {
          client_id: string
          code_challenge: string
          code_hash: string
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          redirect_uri: string
          resource: string
          scope: string
          user_id: string
        }
        Update: {
          client_id?: string
          code_challenge?: string
          code_hash?: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          redirect_uri?: string
          resource?: string
          scope?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ra_oauth_codes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "ra_oauth_clients"
            referencedColumns: ["client_id"]
          },
        ]
      }
      ra_oauth_tokens: {
        Row: {
          client_id: string
          created_at: string
          expires_at: string
          kind: Database["public"]["Enums"]["ra_oauth_token_kind"]
          replaced_by: string | null
          resource: string
          revoked_at: string | null
          scope: string
          token_hash: string
          user_id: string
        }
        Insert: {
          client_id: string
          created_at?: string
          expires_at: string
          kind: Database["public"]["Enums"]["ra_oauth_token_kind"]
          replaced_by?: string | null
          resource: string
          revoked_at?: string | null
          scope: string
          token_hash: string
          user_id: string
        }
        Update: {
          client_id?: string
          created_at?: string
          expires_at?: string
          kind?: Database["public"]["Enums"]["ra_oauth_token_kind"]
          replaced_by?: string | null
          resource?: string
          revoked_at?: string | null
          scope?: string
          token_hash?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ra_oauth_tokens_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "ra_oauth_clients"
            referencedColumns: ["client_id"]
          },
        ]
      }
      ra_social_accounts: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string | null
          external_id: string
          handle: string | null
          id: string
          is_primary: boolean
          platform: Database["public"]["Enums"]["ra_platform"]
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          external_id: string
          handle?: string | null
          id?: string
          is_primary?: boolean
          platform: Database["public"]["Enums"]["ra_platform"]
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          external_id?: string
          handle?: string | null
          id?: string
          is_primary?: boolean
          platform?: Database["public"]["Enums"]["ra_platform"]
          updated_at?: string
        }
        Relationships: []
      }
      ra_studio_daily: {
        Row: {
          account_id: string
          comments: number | null
          day: string
          followers: number | null
          followers_gained: number | null
          imported_at: string
          likes: number | null
          new_viewers: number | null
          profile_views: number | null
          returning_viewers: number | null
          shares: number | null
          source_file: string | null
          total_viewers: number | null
          updated_at: string
          views: number | null
        }
        Insert: {
          account_id: string
          comments?: number | null
          day: string
          followers?: number | null
          followers_gained?: number | null
          imported_at?: string
          likes?: number | null
          new_viewers?: number | null
          profile_views?: number | null
          returning_viewers?: number | null
          shares?: number | null
          source_file?: string | null
          total_viewers?: number | null
          updated_at?: string
          views?: number | null
        }
        Update: {
          account_id?: string
          comments?: number | null
          day?: string
          followers?: number | null
          followers_gained?: number | null
          imported_at?: string
          likes?: number | null
          new_viewers?: number | null
          profile_views?: number | null
          returning_viewers?: number | null
          shares?: number | null
          source_file?: string | null
          total_viewers?: number | null
          updated_at?: string
          views?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "ra_studio_daily_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ra_social_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      ra_studio_demographics: {
        Row: {
          account_id: string
          captured_on: string
          dimension: string
          imported_at: string
          label: string
          share: number
          source_file: string | null
        }
        Insert: {
          account_id: string
          captured_on: string
          dimension: string
          imported_at?: string
          label: string
          share: number
          source_file?: string | null
        }
        Update: {
          account_id?: string
          captured_on?: string
          dimension?: string
          imported_at?: string
          label?: string
          share?: number
          source_file?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ra_studio_demographics_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ra_social_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      ra_studio_follower_activity: {
        Row: {
          account_id: string
          active_followers: number
          day: string
          hour: number
          imported_at: string
          source_file: string | null
        }
        Insert: {
          account_id: string
          active_followers: number
          day: string
          hour: number
          imported_at?: string
          source_file?: string | null
        }
        Update: {
          account_id?: string
          active_followers?: number
          day?: string
          hour?: number
          imported_at?: string
          source_file?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ra_studio_follower_activity_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ra_social_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      ra_video_comments: {
        Row: {
          commented_at: string
          external_id: string
          first_seen_at: string
          like_count: number | null
          reply_count: number | null
          text: string
          updated_at: string
          username: string | null
          video_id: string
        }
        Insert: {
          commented_at: string
          external_id: string
          first_seen_at?: string
          like_count?: number | null
          reply_count?: number | null
          text?: string
          updated_at?: string
          username?: string | null
          video_id: string
        }
        Update: {
          commented_at?: string
          external_id?: string
          first_seen_at?: string
          like_count?: number | null
          reply_count?: number | null
          text?: string
          updated_at?: string
          username?: string | null
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ra_video_comments_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "ra_video_latest_snapshot"
            referencedColumns: ["video_id"]
          },
          {
            foreignKeyName: "ra_video_comments_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "ra_videos"
            referencedColumns: ["id"]
          },
        ]
      }
      ra_video_meta: {
        Row: {
          confidence: number
          cuenta_ficha: string | null
          estado: string | null
          experimento: string | null
          ficha_path: string
          formato: string | null
          frontmatter: Json
          imported_at: string
          matched_by: string
          titulo: string | null
          updated_at: string
          video_id: string
          voz: string | null
        }
        Insert: {
          confidence?: number
          cuenta_ficha?: string | null
          estado?: string | null
          experimento?: string | null
          ficha_path: string
          formato?: string | null
          frontmatter?: Json
          imported_at?: string
          matched_by: string
          titulo?: string | null
          updated_at?: string
          video_id: string
          voz?: string | null
        }
        Update: {
          confidence?: number
          cuenta_ficha?: string | null
          estado?: string | null
          experimento?: string | null
          ficha_path?: string
          formato?: string | null
          frontmatter?: Json
          imported_at?: string
          matched_by?: string
          titulo?: string | null
          updated_at?: string
          video_id?: string
          voz?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ra_video_meta_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: true
            referencedRelation: "ra_video_latest_snapshot"
            referencedColumns: ["video_id"]
          },
          {
            foreignKeyName: "ra_video_meta_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: true
            referencedRelation: "ra_videos"
            referencedColumns: ["id"]
          },
        ]
      }
      ra_video_snapshots: {
        Row: {
          avg_watch_ms: number | null
          captured_at: string
          comments: number
          id: number
          likes: number
          reach: number | null
          saved: number | null
          shares: number
          total_watch_ms: number | null
          video_id: string
          views: number
        }
        Insert: {
          avg_watch_ms?: number | null
          captured_at?: string
          comments: number
          id?: never
          likes: number
          reach?: number | null
          saved?: number | null
          shares: number
          total_watch_ms?: number | null
          video_id: string
          views: number
        }
        Update: {
          avg_watch_ms?: number | null
          captured_at?: string
          comments?: number
          id?: never
          likes?: number
          reach?: number | null
          saved?: number | null
          shares?: number
          total_watch_ms?: number | null
          video_id?: string
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "ra_video_snapshots_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "ra_videos"
            referencedColumns: ["id"]
          },
        ]
      }
      ra_videos: {
        Row: {
          account_id: string
          caption: string | null
          created_at: string
          duration_s: number | null
          external_id: string
          hashtags: string[]
          id: string
          platform: Database["public"]["Enums"]["ra_platform"]
          published_at: string
          thumbnail_url: string | null
          updated_at: string
          url: string | null
        }
        Insert: {
          account_id: string
          caption?: string | null
          created_at?: string
          duration_s?: number | null
          external_id: string
          hashtags?: string[]
          id?: string
          platform: Database["public"]["Enums"]["ra_platform"]
          published_at: string
          thumbnail_url?: string | null
          updated_at?: string
          url?: string | null
        }
        Update: {
          account_id?: string
          caption?: string | null
          created_at?: string
          duration_s?: number | null
          external_id?: string
          hashtags?: string[]
          id?: string
          platform?: Database["public"]["Enums"]["ra_platform"]
          published_at?: string
          thumbnail_url?: string | null
          updated_at?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ra_videos_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "ra_social_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      ra_video_latest_snapshot: {
        Row: {
          captured_at: string | null
          comments: number | null
          likes: number | null
          saved: number | null
          shares: number | null
          video_id: string | null
          views: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      ra_oauth_token_kind: "access" | "refresh"
      ra_platform: "tiktok" | "instagram"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
      ra_oauth_token_kind: ["access", "refresh"],
      ra_platform: ["tiktok", "instagram"],
    },
  },
} as const
