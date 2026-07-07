import json

env = {}
with open('env.sa', encoding='utf-8') as f:
    for line in f:
        line = line.strip()
        if not line or '=' not in line:
            continue
        k, v = line.split('=', 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == '"' and v[-1] == '"':
            v = v[1:-1]
        env[k] = v

# turn the literal two-char  \n  sequences into real newlines
pk = env['SA_PRIVATE_KEY'].replace('\\n', '\n')

obj = {
    'type': 'service_account',
    'client_email': env['SA_CLIENT_EMAIL'],
    'private_key_id': env.get('SA_PRIVATE_KEY_ID', ''),
    'private_key': pk,
}

with open('sa_key.json', 'w', encoding='utf-8') as f:
    json.dump(obj, f, ensure_ascii=False, indent=2)

# verification (no secret material printed)
real_newlines = pk.count('\n')
print('client_email      :', obj['client_email'])
print('starts with header:', pk.startswith('-----BEGIN PRIVATE KEY-----'))
print('ends with footer  :', pk.rstrip().endswith('-----END PRIVATE KEY-----'))
print('real newline count:', real_newlines)
print('contains literal backslash-n:', '\\n' in pk)
print('wrote sa_key.json')
