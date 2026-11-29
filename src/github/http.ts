export interface HttpRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  text: string;
  json: unknown;
  headers: Record<string, string>;
}

export interface HttpClient {
  request(request: HttpRequest): Promise<HttpResponse>;
}
