-- Checks for add-terms.sql. Run on a scratch database after every add-*.sql.
do $$
declare
  d uuid; owner uuid; kim uuid; gone uuid; t1 bigint; t2 bigint; v integer; a bigint; r record;
begin
  insert into shop.fittings_dealers (name, slug) values ('Terms Shop', 'terms-shop') returning id into d;
  insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role, is_owner) values (d, 'own@terms.example', 'Olive', 'scrypt$a$b', 'manager', true) returning id into owner;
  insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role) values (d, 'kim@terms.example', 'Kim', 'scrypt$a$b', 'worker') returning id into kim;
  insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role, disabled) values (d, 'gone@terms.example', 'Gone', 'scrypt$a$b', 'worker', true) returning id into gone;

  -- Nothing to accept until something is published.
  begin perform shop.fittings_terms_accept('staff_notice', 1, kim); raise exception 'accepted nothing';
  exception when others then if sqlerrm not like '%nothing published%' then raise; end if; end;

  -- A draft can be written and changed; it can't arrive published, and only publish() numbers it.
  begin insert into shop.fittings_terms (kind, version, title, body, published_at) values ('dealer_agreement', 1, 'x', 'x', now()); raise exception 'arrived published';
  exception when others then if sqlerrm not like '%starts as a draft%' then raise; end if; end;
  insert into shop.fittings_terms (kind, title, body, written_by) values ('dealer_agreement', 'Dealer agreement', '', 'Owner') returning id into t1;
  begin insert into shop.fittings_terms (kind, title, body) values ('dealer_agreement', 'Second draft', 'x'); raise exception 'two drafts';
  exception when unique_violation then null; end;
  begin perform shop.fittings_terms_publish('dealer_agreement', 'Owner'); raise exception 'published an empty draft';
  exception when others then if sqlerrm not like '%nothing written%' then raise; end if; end;
  update shop.fittings_terms set body = 'The words from the attorney.', summary = 'First version.' where id = t1;
  begin update shop.fittings_terms set version = 1, published_at = now() where id = t1; raise exception 'published by hand';
  exception when others then if sqlerrm not like '%publish it with%' then raise; end if; end;
  v := shop.fittings_terms_publish('dealer_agreement', 'Owner');
  select * into r from shop.fittings_terms where id = t1;
  if v <> 1 or r.version <> 1 or r.published_at is null or r.published_by <> 'Owner' then raise exception 'publish wrong: %', row_to_json(r); end if;
  -- Terms of service get an accept-by date: 30 days unless told otherwise.
  if r.accept_by is distinct from r.published_at + interval '30 days' then raise exception 'accept-by wrong: %', row_to_json(r); end if;

  -- Published is kept as written: no change, no delete.
  begin update shop.fittings_terms set body = 'changed' where id = t1; raise exception 'a published version changed';
  exception when others then if sqlerrm not like '%kept as written%' then raise; end if; end;
  begin delete from shop.fittings_terms where id = t1; raise exception 'a published version was deleted';
  exception when others then if sqlerrm not like '%kept as written%' then raise; end if; end;

  -- The dealer agreement is accepted by an owner, for the dealership. Not by a worker, not by a disabled login.
  begin perform shop.fittings_terms_accept('dealer_agreement', 1, kim); raise exception 'a worker accepted for the dealership';
  exception when others then if sqlerrm not like '%owner only%' then raise; end if; end;
  begin perform shop.fittings_terms_accept('staff_notice', 1, gone); raise exception 'a disabled login';
  exception when others then if sqlerrm not like '%nothing published%' and sqlerrm not like '%not a login%' then raise; end if; end;
  a := shop.fittings_terms_accept('dealer_agreement', 1, owner);
  if shop.fittings_terms_accept('dealer_agreement', 1, owner) <> a then raise exception 'accepted twice'; end if;
  select * into r from shop.fittings_terms_accepted where id = a;
  if r.dealer_id <> d or not r.as_owner or r.user_name <> 'Olive' or r.user_email <> 'own@terms.example' then raise exception 'acceptance wrong: %', row_to_json(r); end if;
  begin update shop.fittings_terms_accepted set accepted_at = now() - interval '1 year' where id = a; raise exception 'an acceptance was changed';
  exception when others then if sqlerrm like '%was changed%' then raise; end if; end;

  -- A new version: the old acceptance stays, and the page's old version number is refused.
  insert into shop.fittings_terms (kind, title, body, summary) values ('dealer_agreement', 'Dealer agreement', 'New words.', 'Section 4 changed.') returning id into t2;
  begin perform shop.fittings_terms_publish('dealer_agreement', 'Owner', 400); raise exception 'more than a year to accept';
  exception when others then if sqlerrm not like '%days out of range%' then raise; end if; end;
  begin perform shop.fittings_terms_publish('dealer_agreement', 'Owner', -1); raise exception 'negative days';
  exception when others then if sqlerrm not like '%days out of range%' then raise; end if; end;
  -- An accept-by date can't be set on a draft by hand.
  begin update shop.fittings_terms set accept_by = now() where id = t2; raise exception 'accept-by on a draft';
  exception when check_violation then null; end;
  perform shop.fittings_terms_publish('dealer_agreement', 'Owner', 14);
  select * into r from shop.fittings_terms where id = t2;
  if r.accept_by is distinct from r.published_at + interval '14 days' then raise exception 'accept-by not 14 days: %', row_to_json(r); end if;
  begin perform shop.fittings_terms_accept('dealer_agreement', 1, owner); raise exception 'accepted an old version';
  exception when others then if sqlerrm not like '%newer version%' then raise; end if; end;
  perform shop.fittings_terms_accept('dealer_agreement', 2, owner);
  if (select count(*) from shop.fittings_terms_accepted where user_id = owner) <> 2 then raise exception 'old acceptance lost'; end if;

  -- The staff notice: anyone with a login.
  insert into shop.fittings_terms (kind, title, body) values ('staff_notice', 'Staff notice', 'How we keep customer details.');
  perform shop.fittings_terms_publish('staff_notice', 'Owner');
  if (select accept_by from shop.fittings_terms where kind = 'staff_notice' and version = 1) is not null then raise exception 'the staff notice got an accept-by date'; end if;
  perform shop.fittings_terms_accept('staff_notice', 1, kim);
  if (select count(*) from shop.fittings_terms_accepted a join shop.fittings_terms t on t.id = a.terms_id where t.kind = 'staff_notice') <> 1 then raise exception 'staff notice not kept'; end if;

  -- A draft can be thrown away; a published version can't.
  insert into shop.fittings_terms (kind, title, body) values ('staff_notice', 'Next notice', 'Draft.');
  delete from shop.fittings_terms where kind = 'staff_notice' and published_at is null;

  raise notice 'terms: all passed';
end $$;

set role service_role;
do $$
declare u uuid;
begin
  select id into u from shop.fittings_dealer_users where email = 'kim@terms.example';
  begin insert into shop.fittings_terms_accepted (terms_id, dealer_id, user_id) select id, (select dealer_id from shop.fittings_dealer_users where id = u), u from shop.fittings_terms limit 1; raise exception 'the app wrote an acceptance directly';
  exception when insufficient_privilege then null; end;
  insert into shop.fittings_terms (kind, title, body) values ('staff_notice', 'App draft', 'x');
  perform shop.fittings_terms_publish('staff_notice', 'App');
  perform shop.fittings_terms_accept('staff_notice', 2, u);
end $$;
reset role;
do $$ begin raise notice 'terms as the app: all passed'; end $$;
