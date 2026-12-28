#!/usr/bin/env python3
"""Test-only llama-server stand-in. No model inference is performed."""
# Pinned upstream API and diagnostic references are in straggler/desktop/README.md.
import os
import sys

if '--version' in sys.argv:
    print(os.environ.get('TEST_BACKEND_VERSION', 'version: 0.9.0-test (build 42, commit abc1234)'), file=sys.stderr)
    sys.exit()
if '--help' in sys.argv:
    print('--embeddings\n--no-webui\n--api-key')
    if not os.environ.get('TEST_NO_MOE_CACHE_FIT'):
        print('--moe-cache-fit')
    if not os.environ.get('TEST_NO_LAZY_MODE'):
        print('-lzm, --lazy-mode MODE')
    shard_flag = os.environ.get('TEST_SHARD_FLAG', '--shard')
    if shard_flag:
        print(f'{shard_flag} FNAME,...')
    print('--spec-type none,draft-mtp,draft-dspark\n--spec-draft-model FNAME')
    if not os.environ.get('TEST_NO_REASONING_BUDGET'):
        print('--reasoning-budget N')
    print('--slots\n--cache-ram N\n--log-disable\n--jinja\n--chat-template-file JINJA_TEMPLATE_FILE')
    print('--mmproj FNAME\n--model FNAME\n--port PORT\n--host HOST\n--ctx-size N\n--cache-type-k TYPE\n--cache-type-v TYPE\n--split-mode MODE\n--tensor-split N\n--fit-target N\n--device DEV\n--threads N\n--gpu-layers N\n--batch-size N\n--ubatch-size N\n--temperature N\n--top-p N\n--top-k N\n--min-p N\n--repeat-penalty N\n--presence-penalty N\n--frequency-penalty N\n--seed N\n--n-predict N')
    sys.exit()
if '--list-devices' in sys.argv:
    print('Available devices:\n  Test0: Test accelerator (8192 MiB, 6144 MiB free)')
    sys.exit()

# Capability probes exit without loading the HTTP server.
import argparse
import csv
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import time

parser = argparse.ArgumentParser()
parser.add_argument('--embeddings', action='store_true')
parser.add_argument('--no-webui', action='store_true')
parser.add_argument('--model')
parser.add_argument('--mmproj')
parser.add_argument('--port', type=int)
parser.add_argument('--host')
parser.add_argument('--jinja', action='store_true')
parser.add_argument('--chat-template-file')
parser.add_argument('--reasoning-budget', type=int)
parser.add_argument('--spec-type')
parser.add_argument('--spec-draft-model')
parser.add_argument('--shard', '--ple', type=lambda value: next(csv.reader([value], strict=True)))
parser.add_argument('--moe-cache-fit', action='store_true')
parser.add_argument('--lazy-mode', choices=['on', 'off', 'auto'])
parser.add_argument('--slots', action='store_true')
parser.add_argument('--cache-ram')
parser.add_argument('--log-disable', action='store_true')
for flag in ('ctx-size', 'cache-type-k', 'cache-type-v', 'split-mode', 'tensor-split', 'fit-target', 'device', 'threads', 'gpu-layers', 'batch-size', 'ubatch-size', 'temperature', 'top-p', 'top-k', 'min-p', 'repeat-penalty', 'presence-penalty', 'frequency-penalty', 'seed', 'n-predict'):
    parser.add_argument('--' + flag)
options = parser.parse_args()
if os.environ.get('TEST_LAUNCH'):
    with open(os.environ['TEST_LAUNCH'], 'w') as record:
        json.dump(vars(options), record)


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def do_GET(self):
        data = {'status': 'ok', 'pid': os.getpid()}
        if self.path == '/slots':
            data = [{'id': 7, 'is_processing': False}]
        if self.path == '/props':
            default_context = '65536' if os.environ.get('TEST_FILE_TOOLS') else '4096'
            data = {'modalities': {'vision': os.path.exists(os.environ['TEST_REQUEST'] + '.vision')}, 'default_generation_settings': {'n_ctx': int(os.environ.get('TEST_CONTEXT', default_context))},
                    'chat_template_caps': {'supports_system_role': True, 'supports_reasoning_effort': True,
                                           'reasoning_effort_levels': ['low', 'high', 'low']}}
            if os.environ.get('TEST_TOOLS') or os.environ.get('TEST_FILE_TOOLS'):
                data['chat_template_caps'].update({'supports_tools': True, 'supports_tool_calls': True})
            if os.environ.get('TEST_PARALLEL_TOOLS'):
                data['chat_template_caps']['supports_parallel_tool_calls'] = True
                data['total_slots'] = 2
            if os.path.exists(os.environ['TEST_REQUEST'] + '.context-unavailable'):
                data['default_generation_settings'] = {}
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if options.embeddings:
            assert self.path == '/v1/embeddings' and options.no_webui and options.log_disable
            assert options.host == '127.0.0.1' and options.device == 'none'
            assert self.headers.get('Authorization') == 'Bearer ' + os.environ['LLAMA_API_KEY']
            values = request['input']
            with open(os.environ['TEST_REQUEST'] + '.vectors', 'a') as record:
                record.write(str(len(values)) + '\n')
            body = json.dumps({'data': [{'index': i, 'embedding': [0, 1] if 'unrelated' in v else [1, 0]}
                                        for i, v in enumerate(values)]}).encode()
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == '/slots/7?action=erase':
            with open(os.environ['TEST_REQUEST'] + '.erase', 'w') as record:
                record.write('slot 7 erased')
            body = json.dumps({'id_slot': 7, 'n_erased': 12}).encode()
            self.send_response(503 if os.environ.get('TEST_ERASE_FAIL') else 200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == '/tokenize':
            assert request.get('add_special') is False
            assert request.get('with_pieces') is False
            with open(os.environ['TEST_REQUEST'] + '.tokenize', 'w') as record:
                json.dump(request, record)
            content = request['content']
            bytes_per_token = int(os.environ.get('TEST_BYTES_PER_TOKEN', '4'))
            body = json.dumps({'tokens': list(range((len(content.encode()) + bytes_per_token - 1) // bytes_per_token))}).encode()
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == '/apply-template':
            default_mode = os.environ['TEST_REQUEST'] + '.reasoning-default'
            default = 'on'
            if os.path.exists(default_mode):
                with open(default_mode) as mode:
                    default = mode.read().strip()
            thinking = request.get('chat_template_kwargs', {}).get('enable_thinking')
            if thinking is None or default == 'unchanged':
                suffix = {'on': '<think>', 'off': '</think>', 'distinct': '<adaptive>',
                          'unchanged': '<think>'}.get(default)
            else:
                suffix = '<think>' if thinking else '</think>'
            prompt = '\n\n'.join(message['content'] for message in request['messages'])
            body = json.dumps({'prompt': prompt + suffix if suffix is not None else False}).encode()
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        planning = any(tool.get('function', {}).get('name') == 'plan_file_writes'
                       for tool in request.get('tools', []))
        if not planning:
            payload = json.dumps(request)
            with open(os.environ['TEST_REQUEST'], 'w') as record:
                record.write(payload)
            with open(os.environ['TEST_REQUEST'] + '.turns', 'a') as record:
                record.write(payload + '\n')
        # Failed assistant turns are omitted, so consecutive user turns can be
        # merged. Fixture control words belong to the final user paragraph.
        content = request['messages'][-1]['content']
        if isinstance(content, list):
            content = '\n'.join(part.get('text', '') for part in content if part.get('type') == 'text')
        prompt = content.split('\n\n')[-1]
        if os.environ.get('TEST_EMIT_PROMPT_LOG'):
            print(prompt, file=sys.stderr, flush=True)
        if request.get('response_format', {}).get('type') == 'json_object' and request.get('stream') is False:
            finding = {'answer': 'A test result.', 'quote': 'Hardware', 'groups': ['Hardware', ' hardware ']}
            if '<title>R&amp;D  5</title>' in content:
                finding = {'answer': 'Title found.', 'quote': 'R&D 5', 'tags': ['Devices'], 'values': {'Count': 5}}
            if 'csv-recovery-example' in content:
                finding = {'answer': 'Unsupported result.', 'quote': 'reformatted text'}
                if content.startswith('Recover a source citation.'):
                    finding = {'answer': 'The shipment is delayed.', 'quote': 'delayed',
                               'source_line': 3, 'tags': ['Shipment']}
            if 'multiline-table-example' in content:
                finding = {'answer': 'Unsupported.', 'quote': 'A regenerated row'}
                if content.startswith('Recover a source citation.'):
                    invalid = os.path.exists(os.environ['TEST_REQUEST'] + '.bad-cell')
                    if not invalid and 'schema' in request['response_format']:
                        self.send_error(400, 'Unsupported schema')
                        return
                    finding = {'answer': 'The date was revised.', 'tags': ['Schedule'],
                               'anchor': '2030-05-01', 'source_row': 2,
                               'source_column': 99 if invalid else 2, 'uncertain': ''}
            if 'repair-example' in content and not content.startswith('Correct this output error'):
                finding = {'quote': 'Hardware', 'tags': ['Hardware']}
            if 'persistent-example' in content:
                finding = {'quote': 'Hardware', 'tags': ['Hardware']}
            if 'tag-recovery-example' in content:
                finding = {'answer': 'Example.', 'quote': 'Hardware', 'tags': ['CPU', 'Processor', 'Storage']}
            if content.startswith('Identify only exact synonyms'):
                finding = {'pairs': []}
                if 'Processor' in content:
                    if os.path.exists(os.environ['TEST_REQUEST'] + '.invalid'):
                        if 'schema' in request['response_format']:
                            self.send_error(400, 'Unsupported schema')
                            return
                        finding = {'pairs': [['untrusted label', 1]]}
                    elif 'Correction:' in content:
                        finding = {'pairs': [[0, 1]]}
                    else:
                        finding = {'pairs': [[0]]}
            if 'comparison-example' in content:
                finding = {'answer': 'Only the current price is listed.', 'quote': 'Hardware',
                           'uncertain': 'needs_comparison'}
            if 'ambiguous-example' in content:
                finding = {'answer': 'Two prices are listed.', 'quote': 'Hardware',
                           'uncertain': 'The current price is unclear.'}
            if content.startswith('Synthesize local evidence.'):
                invalid = os.path.exists(os.environ['TEST_REQUEST'] + '.bad-report')
                finding = {'findings': [{'section': 'Summary', 'text': 'A shared finding.',
                                         'sources': [999] if invalid else [0, 1]}]}
            body = json.dumps({'choices': [{'message': {'content': json.dumps(finding)}}]}).encode()
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if prompt == 'context-reject':
            # Pinned server-context.cpp rejects oversized input before the first
            # SSE event, including stream:true requests. Never simulate truncation.
            body = json.dumps({'error': {
                'code': 400,
                'type': 'exceed_context_size_error',
                'message': 'request (5000 tokens) exceeds the available context size (4096 tokens), try increasing it',
                'n_prompt_tokens': 5000,
                'n_ctx': 4096,
            }}).encode()
            self.send_response(400)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if prompt in ('oom', 'compute-error'):
            if prompt == 'oom':
                report_memory_failure()
            body = b'{"error":{"code":500,"message":"Compute error.","type":"server_error"}}'
            self.send_response(500)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if prompt in ('reject', 'context-reject-lookalike', 'malformed-error'):
            errors = {
                'reject': b'{"error":{"message":"Unsupported chat template"}}',
                'context-reject-lookalike': b'{"error":{"type":"invalid_request_error","message":"exceed_context_size_error: private test details"}}',
                'malformed-error': b'{"error":{"type":"exceed_context_size_error","message":"private test details"',
            }
            body = errors[prompt]
            self.send_response(400)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.close_connection = True
        try:
            tool_count = sum(message['role'] == 'tool' for message in request['messages'])
            tool_actions = json.loads(os.environ.get('TEST_TOOL_ACTIONS', os.environ.get('TEST_FILE_TOOLS', 'null')))
            web_final_round = os.environ.get('TEST_WEB_FINAL_ROUND')
            if planning:
                writes = tool_actions.get('plan', []) if isinstance(tool_actions, dict) else []
                plan = {'writes': writes}
                if isinstance(tool_actions, dict) and 'unnamed_file' in tool_actions:
                    plan['unnamed_file'] = tool_actions['unnamed_file']
                fragments = [{'index': 0, 'id': 'fixture_plan', 'type': 'function',
                              'function': {'name': 'plan_file_writes',
                                           'arguments': json.dumps(plan)}}]
                self.send_tool_fragments(fragments, 'tool_calls')
                return
            if request.get('tools') and tool_actions:
                actions = tool_actions['actions'] if isinstance(tool_actions, dict) else tool_actions
                round_index = sum(bool(message.get('tool_calls')) for message in request['messages'])
                round_index += any(
                    message.get('role') == 'user'
                    and 'Straggler is finishing incomplete file writes.' in message.get('content', '')
                    for message in request['messages']
                )
                if round_index < len(actions):
                    action = actions[round_index]
                    if isinstance(action, list):
                        name, arguments, finish = action
                        action = {'calls': [[name, arguments]], 'finish': finish}
                    fragments = []
                    if 'content' in action:
                        event = {'choices': [{'delta': {'content': action['content']}}]}
                        self.wfile.write(('data: ' + json.dumps(event) + '\n\n').encode())
                    for index, (name, arguments, *ids) in enumerate(action.get('calls', [])):
                        if not isinstance(arguments, str):
                            arguments = json.dumps(arguments)
                        middle = len(arguments) // 2
                        fragments.extend([
                            {'index': index, 'id': ids[0] if ids else f'file_call_{round_index}_{index}', 'type': 'function',
                             'function': {'name': name[:4], 'arguments': arguments[:middle]}},
                            {'index': index, 'function': {'name': name[4:], 'arguments': arguments[middle:]}},
                        ])
                    self.send_tool_fragments(fragments, action['finish'], action.get('reasoning'), action.get('done', True))
                    return
            elif web_final_round or (
                request.get('tools') and tool_count < int(os.environ.get('TEST_TOOL_ROUNDS', '1'))
            ):
                # Leave the provider budget available until the final request without tools.
                name = 'unknown_search' if web_final_round and request.get('tools') else 'web_search'
                fragments = [
                    {'index': 0, 'id': 'call_fixture', 'type': 'function', 'function': {'name': name[:4], 'arguments': '{"que'}},
                    {'index': 0, 'function': {'name': name[4:], 'arguments': 'ry":"contract query"}'}},
                ]
                self.send_tool_fragments(fragments, 'tool_calls')
                return
            if prompt == 'animation-performance':
                def send_delta(delta):
                    event = {'choices': [{'delta': delta}]}
                    self.wfile.write(('data: ' + json.dumps(event, ensure_ascii=False) + '\n\n').encode())
                    self.wfile.flush()

                time.sleep(0.6)
                send_delta({'reasoning_content': 'Thinking about a longer Markdown response.'})
                time.sleep(1.2)
                content = '## Streamed answer\n\n' + 'A **local** answer with caffè ☕.\n\n' * 80
                for offset in range(0, len(content), 16):
                    send_delta({'content': content[offset:offset + 16]})
                    time.sleep(0.008)
            else:
                answer = 'caffè ☕'
                if prompt == 'Native test question':
                    answer += '\n\nInline \\(x^2\\).\n\n$$\n\\frac{a}{b}\n$$\n\n```python\nprint(1)\n```'
                event = 'data: ' + json.dumps({'choices': [{'delta': {'content': answer, 'reasoning_content': 'Thinking'}}], 'timings': {'cache_n': 10, 'prompt_n': 20, 'predicted_n': 2, 'predicted_ms': 100, 'predicted_per_second': 20, 'prompt_ms': 30}}, ensure_ascii=False) + '\r\n\r\n'
                for byte in event.encode():
                    self.wfile.write(bytes([byte]))
                    self.wfile.flush()
            if prompt == 'memory-warning':
                print('warning: out of memory, using a smaller allocation; recovered', file=sys.stderr, flush=True)
            if prompt == 'oom-stream':
                # The test acknowledges receipt before the independent log failure.
                deadline = time.monotonic() + 5
                while (
                    not os.path.exists(os.environ['TEST_REQUEST'] + '.continue')
                    and time.monotonic() < deadline
                ):
                    time.sleep(0.01)
                report_memory_failure()
            if prompt in ('wait', 'oom-stream'):
                while True:
                    self.wfile.write(b': heartbeat\n\n')
                    self.wfile.flush()
                    time.sleep(0.02)
            elif prompt != 'interrupted':
                self.wfile.write(b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":30,"completion_tokens":2,"total_tokens":32}}\n\ndata: [DONE]\n\n')
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_tool_fragments(self, fragments, finish, reasoning=None, done=True):
        if reasoning:
            event = {'choices': [{'delta': {'reasoning_content': reasoning}}]}
            self.wfile.write(('data: ' + json.dumps(event) + '\n\n').encode())
        for fragment in fragments:
            event = {'choices': [{'delta': {'tool_calls': [fragment]}}]}
            self.wfile.write(('data: ' + json.dumps(event) + '\n\n').encode())
            self.wfile.flush()
        if finish:
            event = {'choices': [{'delta': {}, 'finish_reason': finish}]}
            self.wfile.write(('data: ' + json.dumps(event) + '\n\n').encode())
        if done:
            self.wfile.write(b'data: [DONE]\n\n')
        self.wfile.flush()


def report_memory_failure():
    print('error: Insufficient Memory (kIOGPUCommandBufferCallbackErrorOutOfMemory)', file=sys.stderr, flush=True)
    print('backend is in error state from a previous command buffer failure - recreate the backend to recover', file=sys.stderr, flush=True)


if os.environ.get('TEST_SERVER_MODE') == 'oom-init' or os.path.exists(os.environ['TEST_REQUEST'] + '.oom-init'):
    report_memory_failure()
print('Test server started', flush=True)
ThreadingHTTPServer((options.host, options.port), Handler).serve_forever()
