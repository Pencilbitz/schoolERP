-- Supabase's advisor flagged these row-level security policies (lint 0003,
-- auth_rls_initplan): they called auth.uid(), auth.jwt() or current_setting()
-- bare, which Postgres evaluates again for every row it checks. Each call is
-- now wrapped as `( select auth.uid() )`, which Postgres evaluates once per
-- statement as an initplan. The functions return the same value for the whole
-- statement, so every policy admits exactly the rows it did; only the cost
-- changes. ALTER POLICY keeps each policy's name, command and roles.
--
-- 47 policies, generated from the live definitions on 2026-12-11.

-- Fail fast rather than queue behind a long query and hold up the API.
set local lock_timeout = '5s';

alter policy "Users can access their school GRNs" on "public"."inventory_purchase_grns"
  using ((school_id = ((( SELECT auth.jwt() AS jwt) ->> 'school_id'::text))::uuid));

alter policy "Users can access their school PO sequence" on "public"."inventory_po_sequences"
  using ((school_id = ((( SELECT auth.jwt() AS jwt) ->> 'school_id'::text))::uuid));

alter policy "Users can access their school bills" on "public"."inventory_purchase_bills"
  using ((school_id = ((( SELECT auth.jwt() AS jwt) ->> 'school_id'::text))::uuid));

alter policy "Users can access their school purchase orders" on "public"."inventory_purchase_orders"
  using ((school_id = ((( SELECT auth.jwt() AS jwt) ->> 'school_id'::text))::uuid));

alter policy "Users can access their school quotations" on "public"."inventory_quotations"
  using ((school_id = ((( SELECT auth.jwt() AS jwt) ->> 'school_id'::text))::uuid));

alter policy "Users can access their school requirements" on "public"."inventory_purchase_requirements"
  using ((school_id = ((( SELECT auth.jwt() AS jwt) ->> 'school_id'::text))::uuid));

alter policy "Users can access their school returns" on "public"."inventory_purchase_returns"
  using ((school_id = ((( SELECT auth.jwt() AS jwt) ->> 'school_id'::text))::uuid));

alter policy "Users can access their school suppliers" on "public"."inventory_suppliers"
  using ((school_id = ((( SELECT auth.jwt() AS jwt) ->> 'school_id'::text))::uuid));

alter policy "Users can delete their own reports" on "public"."saved_reports"
  using ((( SELECT auth.uid() AS uid) = created_by));

alter policy "Users can insert their own reports" on "public"."saved_reports"
  with check ((( SELECT auth.uid() AS uid) = created_by));

alter policy "Users can update their own reports" on "public"."saved_reports"
  using ((( SELECT auth.uid() AS uid) = created_by))
  with check ((( SELECT auth.uid() AS uid) = created_by));

alter policy "Users can view their own reports" on "public"."saved_reports"
  using ((( SELECT auth.uid() AS uid) = created_by));

alter policy "activity_logs_read" on "public"."activity_logs"
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((actor_id = ( SELECT auth.uid() AS uid)) OR ( SELECT can_access('audit_logs'::text, false) AS can_access))));

alter policy "chat_blocks_delete" on "public"."chat_blocks"
  using ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "chat_blocks_insert" on "public"."chat_blocks"
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (profile_id = ( SELECT auth.uid() AS uid))));

alter policy "chat_blocks_select" on "public"."chat_blocks"
  using ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "chat_monitors_select" on "public"."chat_monitors"
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((monitor_profile_id = ( SELECT auth.uid() AS uid)) OR ( SELECT can_access('audit_logs'::text, false) AS can_access))));

alter policy "chat_reports_insert" on "public"."chat_reports"
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (reporter_id = ( SELECT auth.uid() AS uid)) AND is_conversation_participant(conversation_id)));

alter policy "chat_scheduled_delete" on "public"."chat_scheduled_messages"
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (sender_id = ( SELECT auth.uid() AS uid))));

alter policy "chat_scheduled_insert" on "public"."chat_scheduled_messages"
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (sender_id = ( SELECT auth.uid() AS uid)) AND is_conversation_participant(conversation_id)));

alter policy "chat_scheduled_select" on "public"."chat_scheduled_messages"
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (sender_id = ( SELECT auth.uid() AS uid))));

alter policy "chat_scheduled_update" on "public"."chat_scheduled_messages"
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (sender_id = ( SELECT auth.uid() AS uid))))
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (sender_id = ( SELECT auth.uid() AS uid))));

alter policy "chat_templates_delete" on "public"."chat_templates"
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((owner_profile_id = ( SELECT auth.uid() AS uid)) OR ((owner_profile_id IS NULL) AND ( SELECT can_do('communication_chat'::text, 'edit'::text) AS can_do)))));

alter policy "chat_templates_insert" on "public"."chat_templates"
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((owner_profile_id = ( SELECT auth.uid() AS uid)) OR ((owner_profile_id IS NULL) AND ( SELECT can_do('communication_chat'::text, 'edit'::text) AS can_do)))));

alter policy "chat_templates_select" on "public"."chat_templates"
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((owner_profile_id IS NULL) OR (owner_profile_id = ( SELECT auth.uid() AS uid)))));

alter policy "chat_templates_update" on "public"."chat_templates"
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((owner_profile_id = ( SELECT auth.uid() AS uid)) OR ((owner_profile_id IS NULL) AND ( SELECT can_do('communication_chat'::text, 'edit'::text) AS can_do)))))
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((owner_profile_id = ( SELECT auth.uid() AS uid)) OR ((owner_profile_id IS NULL) AND ( SELECT can_do('communication_chat'::text, 'edit'::text) AS can_do)))));

alter policy "conversation_state_insert" on "public"."conversation_state"
  with check (((profile_id = ( SELECT auth.uid() AS uid)) AND is_conversation_participant(conversation_id)));

alter policy "conversation_state_select" on "public"."conversation_state"
  using ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "conversation_state_update" on "public"."conversation_state"
  using ((profile_id = ( SELECT auth.uid() AS uid)))
  with check ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "device_tokens_delete" on "public"."device_tokens"
  using (((profile_id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_school_admin() AS is_school_admin)));

alter policy "device_tokens_insert" on "public"."device_tokens"
  with check (((profile_id = ( SELECT auth.uid() AS uid)) AND (school_id = ( SELECT current_school_id() AS current_school_id))));

alter policy "device_tokens_select" on "public"."device_tokens"
  using (((profile_id = ( SELECT auth.uid() AS uid)) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT is_school_admin() AS is_school_admin))));

alter policy "login_history_read" on "public"."login_history"
  using (((user_id = ( SELECT auth.uid() AS uid)) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('audit_logs'::text, false) AS can_access))));

alter policy "message_attachments_insert" on "public"."message_attachments"
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (EXISTS ( SELECT 1
   FROM messages m
  WHERE ((m.id = message_attachments.message_id) AND (m.sender_id = ( SELECT auth.uid() AS uid)) AND is_conversation_participant(m.conversation_id))))));

alter policy "message_mentions_insert" on "public"."message_mentions"
  with check (((EXISTS ( SELECT 1
   FROM messages m
  WHERE ((m.id = message_mentions.message_id) AND (m.sender_id = ( SELECT auth.uid() AS uid))))) AND (EXISTS ( SELECT 1
   FROM messages m
  WHERE ((m.id = message_mentions.message_id) AND is_conversation_participant_profile(m.conversation_id, message_mentions.profile_id))))));

alter policy "message_mentions_select" on "public"."message_mentions"
  using ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "message_reactions_delete" on "public"."message_reactions"
  using ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "message_reactions_insert" on "public"."message_reactions"
  with check (((profile_id = ( SELECT auth.uid() AS uid)) AND is_conversation_participant(conversation_id)));

alter policy "message_reactions_update" on "public"."message_reactions"
  using ((profile_id = ( SELECT auth.uid() AS uid)))
  with check ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "message_stars_delete" on "public"."message_stars"
  using ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "message_stars_insert" on "public"."message_stars"
  with check (((profile_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM messages m
  WHERE ((m.id = message_stars.message_id) AND is_conversation_participant(m.conversation_id))))));

alter policy "message_stars_select" on "public"."message_stars"
  using ((profile_id = ( SELECT auth.uid() AS uid)));

alter policy "messages_insert" on "public"."messages"
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (sender_id = ( SELECT auth.uid() AS uid)) AND is_conversation_participant(conversation_id) AND ((( SELECT c.send_policy
   FROM conversations c
  WHERE (c.id = messages.conversation_id)) = 'everyone'::text) OR is_conversation_admin(conversation_id)) AND (NOT chat_conversation_send_blocked(conversation_id))));

alter policy "profiles_insert" on "public"."profiles"
  with check (((id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_school_admin() AS is_school_admin)));

alter policy "profiles_update" on "public"."profiles"
  using (((id = ( SELECT auth.uid() AS uid)) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT is_school_admin() AS is_school_admin)) OR ( SELECT is_super_admin() AS is_super_admin)));

alter policy "schools_insert" on "public"."schools"
  with check ((( SELECT auth.uid() AS uid) IS NOT NULL));

alter policy "user_devices_read" on "public"."user_devices"
  using (((user_id = ( SELECT auth.uid() AS uid)) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT is_school_admin() AS is_school_admin))));
