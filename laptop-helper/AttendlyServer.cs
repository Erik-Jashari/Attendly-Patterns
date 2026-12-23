using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace Attendly.LaptopHelper;

public sealed record Pairing(string Token, string? Course, string? Room);
public sealed record RoomCode(string Code, int ChangesInMs);

/// <summary>The server said no, and asking again will not help. The message is for the professor.</summary>
public sealed class RefusedException(string message) : Exception(message);

/// <summary>No answer, or not a usable one: try again. The message is for the professor.</summary>
public sealed class UnreachableException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>The two requests the helper makes (packages/backend/openapi.yaml, /api/attendance/helper).</summary>
public sealed class AttendlyServer : IDisposable
{
    private readonly HttpClient _http;

    /// <param name="address">e.g. https://attendly.example; http only for this computer, so nobody can read the token</param>
    /// <exception cref="RefusedException">not a usable address</exception>
    public AttendlyServer(string address)
    {
        if (!Uri.TryCreate(address.Trim(), UriKind.Absolute, out var uri)
            || !(uri.Scheme == Uri.UriSchemeHttps || (uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback)))
        {
            throw new RefusedException("Adresa duhet të fillojë me https://");
        }
        _http = new HttpClient { BaseAddress = new Uri(uri.GetLeftPart(UriPartial.Authority)), Timeout = TimeSpan.FromSeconds(8) };
    }

    public Task<Pairing> PairAsync(string code, CancellationToken cancel) =>
        SendAsync<Pairing>(new HttpRequestMessage(HttpMethod.Post, "/api/attendance/helper/pair") { Content = JsonContent.Create(new { code }) }, cancel);

    public Task<RoomCode> GetRoomCodeAsync(string token, CancellationToken cancel)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/attendance/helper/room-code");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return SendAsync<RoomCode>(request, cancel);
    }

    public void Dispose() => _http.Dispose();

    private async Task<T> SendAsync<T>(HttpRequestMessage request, CancellationToken cancel)
    {
        try
        {
            using (request)
            using (var response = await _http.SendAsync(request, cancel))
            {
                if (response.IsSuccessStatusCode)
                {
                    return await response.Content.ReadFromJsonAsync<T>(cancel) ?? throw new JsonException("Empty answer.");
                }
                // The server is restarting or busy: worth another try.
                if (response.StatusCode >= HttpStatusCode.InternalServerError || response.StatusCode == HttpStatusCode.TooManyRequests)
                {
                    throw new UnreachableException("Serveri nuk po përgjigjet.");
                }
                var body = await response.Content.ReadFromJsonAsync<JsonElement>(cancel);
                throw new RefusedException(body.GetProperty("error").GetString() ?? "Serveri e refuzoi kërkesën.");
            }
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            throw new UnreachableException("Nuk ka lidhje me serverin.", e);
        }
        catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException)
        {
            throw new RefusedException("Kjo adresë nuk është e Attendly-t.");
        }
    }
}
